/**
 * Job: Sales Target mail, every Friday at the time in config/autoJobs.json -> jobs.salesTarget.time (18:00 Thai).
 *
 * Replaces the mail the owner writes by hand, "SSA_PO_02_Sales Amount Weekly <date> $<amount>". Four figures, USD only:
 * Target (the month's target from jobs.salesTarget.targets["YYYY-MM"]), Achieved (sales from the 1st of the month up to and including the send
 * date, read from dbo.VW_Web_SalesAllOrdersHD, see services/salesTargetService.js), Amount to achieve Target (Target minus Achieved, never below
 * zero) and % to Target (Achieved / Target, whole percent, the real number even above 100).
 * Data boundary: database SELECT on one view only + email. This job never writes to the database. No customers appear in this mail.
 * Rules: the scheduled run sends on Fridays only (runDays: [5], see jobs/runDays.js: the scheduler does not wake it on other days; a holiday Friday still sends). A month without a valid target is skipped (no mail).
 * A manual send (Run now) and the test mail work on any day, with the month-to-date of that day.
 * A test mail (test: true) is the same mail as the real one, sent only to the test address (jobConfig.recipientsFor).
 * Colours and fonts: jobs/mailTheme.js (REPORT).
 */
const { readMonthSales, readTarget, evaluate } = require('../services/salesTargetService');
const { readJobConfig: readConfigBlock, recipientsFor, noRecipients } = require('./jobConfig');
const { MONTHS_LONG, thaiNow, monthStart, formatDayLong } = require('./thaiTime');
const { FRIDAY, isFriday } = require('./runDays');
const { money, whole, esc } = require('./mailFormat');
const { REPORT, FOOTER_TEXT, reportMail, titleBand, previewPage } = require('./mailTheme');
const { sendJobMail } = require('./sendJobMail');

const id = 'salesTarget';
const label = 'Sales Target Mail';
// Steps shown on the Auto Jobs page after the automatic "Scheduled time" step
const steps = [
  { key: 'read', label: 'Read sales' },
  { key: 'send', label: 'Send mail' },
  { key: 'accepted', label: 'Mail server accepted' },
];

// Start of the subject, in one place so it is easy to change. The mail adds the date and "$<Achieved>" after it (the money sign before the number, decided 2026-12-23).
const SUBJECT_PREFIX = 'SSA_Sales Amount Weekly';

// "2026-12-18" -> "18 December 2026" (Gregorian year)
const formatDay = formatDayLong;

// "2026-12-18" -> "01 – 18 December 2026"; on the 1st just "01 December 2026" (day numbers have two digits)
function formatPeriod(dateThai) {
  const [year, month, day] = dateThai.split('-');
  const last = `${day.padStart(2, '0')} ${MONTHS_LONG[Number(month) - 1]} ${year}`;
  return Number(day) === 1 ? last : `01 – ${last}`;
}

// The card keeps the full width of the mail and the four cells are equal (25 % each), so a longer number makes room by itself.
// A fixed 710px card was tried on 2026-12-23 and dropped: a very long number could run over the cell line.

// The money sign ($) stands before the number, the percent sign after it (decided 2026-12-23)
function kpiCell(name, value, unit, first, width) {
  const edge = first ? '' : `border-left:1px solid ${REPORT.BORDER};`;
  const sign = `<span style="font-size:16px;">${unit}</span>`;
  const shown = unit === '%' ? `${value} ${sign}` : `${sign} ${value}`;
  return `<td width="${width}" valign="top" style="padding:14px 12px 16px 12px;${edge}"><div style="font-size:13px;font-weight:bold;color:${REPORT.TEXT};">${name}</div><div style="padding-top:4px;font-size:20px;font-weight:bold;line-height:1.25;color:${REPORT.NUMBER};white-space:nowrap;">${shown}</div></td>`;
}

/**
 * @param {{ dateThai: string, figures: { target: number, achieved: number, remaining: number, percent: number } }} data
 * @returns {{ subject: string, html: string, text: string }}
 */
function buildEmail({ dateThai, figures }) {
  const subject = `${SUBJECT_PREFIX} ${formatDay(dateThai)} $${money(figures.achieved)}`;
  const heading = `Sales Amount Weekly ${formatPeriod(dateThai)}`;
  const cells = [
    ['Target', money(figures.target), '$'],
    ['Achieved', money(figures.achieved), '$'],
    ['Amount to achieve Target', money(figures.remaining), '$'],
    ['% to Target', whole(figures.percent), '%'],
  ];
  const width = `${Math.floor(10000 / cells.length) / 100}%`;
  const kpiHtml = cells.map(([name, value, unit], i) => kpiCell(name, value, unit, i === 0, width)).join('');

  const html = reportMail([
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;border:1px solid ${REPORT.BORDER};">`,
    titleBand(heading),
    `<tr><td style="padding:0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;"><tr>${kpiHtml}</tr></table></td></tr>`,
    '</table>',
  ]);

  const text = [
    heading,
    '',
    ...cells.map(([name, value, unit]) => `${name} : ${unit === '%' ? `${value} ${unit}` : `${unit} ${value}`}`),
    '',
    FOOTER_TEXT,
  ].join('\n');

  return { subject, html, text };
}

// The block of jobs.salesTarget in the config (undefined when the owner has not added it yet)
const readJobConfig = () => readConfigBlock(id);

/**
 * @param {{ jobConfig: object, allowedDomains: string[], dateThai: string, report?: Function, test?: boolean, dryRun?: boolean,
 *           overrides?: object, mode?: 'schedule'|'mail'|'save'|'both' }} ctx
 *   Scheduled run = mode 'schedule' (the default) without test or dryRun. Only that run skips a day that is not a Friday; the manual
 *   button (mode 'mail') and the test mail send on any day. mode 'save' does nothing: this job has no database save.
 *   test: the same mail, only to overrides.to (the test address).
 * @returns {Promise<{ status: 'ok'|'skipped'|'dry-run', message: string, email?: object, recipientLists: object, recipientResults?: object[], data?: object }>}
 *   Throws when the run failed and may be retried.
 */
async function run({ jobConfig, allowedDomains, dateThai, report = () => {}, test = false, dryRun = false, overrides = {}, mode = 'schedule' }) {
  if (mode === 'save') return { status: 'skipped', message: 'This job has no database save', recipientLists: noRecipients() };
  // Not a Friday: nothing to do, and a recipient typo must not make the run retry on the other six days
  if (mode === 'schedule' && !test && !dryRun && !isFriday(dateThai)) {
    return { status: 'skipped', message: `Not a Friday (${dateThai}), no mail`, recipientLists: noRecipients() };
  }
  const recipientLists = recipientsFor({ jobConfig, overrides, test, allowedDomains });

  const target = readTarget(jobConfig, dateThai);
  if (!target.ok) return { status: 'skipped', message: `${target.message}, no mail`, recipientLists };

  report('read', 'active');
  const sales = await readMonthSales({ dateThai }); // a throw here leaves "read" as the failed step
  const figures = evaluate(target.target, sales.achieved);
  report('read', 'done');

  const data = { sales: { month: target.month, ...figures, from: sales.from, to: sales.to } };
  const email = buildEmail({ dateThai, figures });
  if (dryRun) {
    return { status: 'dry-run', message: `Achieved $${money(figures.achieved)} of $${money(figures.target)} (not sent)`, email, recipientLists, data };
  }

  // Throws when nothing was accepted (safe to retry); once any address accepted, the mail is out and is never sent again
  const sent = await sendJobMail({ lists: recipientLists, email, fromName: jobConfig.fromName, report });
  const { recipientResults, warning } = sent;
  return {
    status: 'ok',
    message: `Achieved $${money(figures.achieved)} of $${money(figures.target)} (${whole(figures.percent)} %), sent to ${sent.acceptedCount} address(es)${warning}`,
    recipientLists,
    recipientResults,
    data,
  };
}

/**
 * What the "Run now" panel shows: the figures a manual mail would carry today. Read only.
 * A missing target or a database problem is reported in `error`, never thrown.
 */
async function peek() {
  const now = thaiNow();
  const result = { dateThai: now.date, nowThai: now.hhmm, month: now.date.slice(0, 7), from: monthStart(now.date), to: now.date, sales: null, error: null };
  const target = readTarget(readJobConfig(), now.date);
  if (!target.ok) {
    result.error = target.message;
    return result;
  }
  try {
    const sales = await readMonthSales({ dateThai: now.date });
    result.sales = evaluate(target.target, sales.achieved);
  } catch (err) {
    result.error = 'Could not read the sales from the database';
    console.warn(`⚠️ [AUTO JOBS] sales target peek: ${err.message}`);
  }
  return result;
}

/** The mail as it would be sent now (Preview button). Read only; no recipients needed; nothing is sent or saved. */
async function preview() {
  const now = thaiNow();
  const target = readTarget(readJobConfig(), now.date);
  if (!target.ok) throw new Error(target.message);
  const sales = await readMonthSales({ dateThai: now.date });
  const email = buildEmail({ dateThai: now.date, figures: evaluate(target.target, sales.achieved) });
  return { subject: email.subject, html: previewPage(email.subject, email.html), nowThai: now.hhmm, chartCount: 0 };
}

module.exports = { id, label, steps, runDays: [FRIDAY], run, buildEmail, peek, preview, isFriday, formatDay, formatPeriod, SUBJECT_PREFIX };
