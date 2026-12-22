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
 */
const { sendMail } = require('../services/mailService');
const { readMonthSales, readTarget, evaluate, monthStart } = require('../services/salesTargetService');
const { loadConfig, resolveRecipients } = require('./jobConfig');
const { thaiClock } = require('./thaiTime');

const id = 'salesTarget';
const label = 'Sales Target Mail';
// Steps shown on the Auto Jobs page after the automatic "Scheduled time" step
const steps = [
  { key: 'read', label: 'Read sales' },
  { key: 'send', label: 'Send mail' },
  { key: 'accepted', label: 'Mail server accepted' },
];

// Start of the subject, in one place so it is easy to change. The mail adds the date and "<Achieved> $" after it.
const SUBJECT_PREFIX = 'SSA_PO_02_Sales Amount Weekly';
const FRIDAY = 5;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// "2026-12-18" -> "18 December 2026" (Gregorian year)
function formatDay(dateThai) {
  const [year, month, day] = dateThai.split('-');
  return `${Number(day)} ${MONTHS[Number(month) - 1]} ${year}`;
}

// "2026-12-18" -> "01 – 18 December 2026"; on the 1st just "01 December 2026" (day numbers have two digits)
function formatPeriod(dateThai) {
  const [year, month, day] = dateThai.split('-');
  const last = `${day.padStart(2, '0')} ${MONTHS[Number(month) - 1]} ${year}`;
  return Number(day) === 1 ? last : `01 – ${last}`;
}

// Thai calendar date 'YYYY-MM-DD' -> is it a Friday (computed from the date alone, never from the machine's time zone)
function isFriday(dateThai) {
  const [y, m, d] = dateThai.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay() === FRIDAY;
}

function money(value) {
  return value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function whole(value) {
  return value.toLocaleString('en-US', { maximumFractionDigits: 0 });
}

function esc(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const FONT = "font-family:Calibri,Tahoma,Arial,sans-serif;";
const NAVY = '#1f3864';
const LINE = '#d0d7e2';
const INK = '#1f2933'; // dark text for labels
const MUTE = '#4f5b69'; // secondary text, dark enough to read on white
const VALUE = '#0b5cad'; // numbers: a clear blue that stands out from the dark grey labels

function kpiCell(name, value, unit, first, width) {
  const edge = first ? '' : `border-left:1px solid ${LINE};`;
  return `<td width="${width}" valign="top" style="padding:14px 12px 16px 12px;${edge}"><div style="font-size:13px;font-weight:bold;color:${INK};">${name}</div><div style="padding-top:4px;font-size:20px;font-weight:bold;line-height:1.25;color:${VALUE};white-space:nowrap;">${value} <span style="font-size:16px;">${unit}</span></div></td>`;
}

/**
 * @param {{ dateThai: string, figures: { target: number, achieved: number, remaining: number, percent: number } }} data
 * @returns {{ subject: string, html: string, text: string }}
 */
function buildEmail({ dateThai, figures }, { test = false } = {}) {
  const subject = `${test ? '[TEST] ' : ''}${SUBJECT_PREFIX} ${formatDay(dateThai)} ${money(figures.achieved)} $`;
  const heading = `Sales Amount Weekly ${formatPeriod(dateThai)}`;
  const cells = [
    ['Target', money(figures.target), '$'],
    ['Achieved', money(figures.achieved), '$'],
    ['Amount to achieve Target', money(figures.remaining), '$'],
    ['% to Target', whole(figures.percent), '%'],
  ];
  const width = `${Math.floor(10000 / cells.length) / 100}%`;
  const kpiHtml = cells.map(([name, value, unit], i) => kpiCell(name, value, unit, i === 0, width)).join('');

  const html = [
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="border-collapse:collapse;background:#ffffff;"><tr><td align="left" style="padding:16px;${FONT}color:#1f2933;">`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;border:1px solid ${LINE};">`,
    `<tr><td bgcolor="${NAVY}" style="padding:14px 16px;background:${NAVY};font-size:20px;font-weight:bold;line-height:1.3;color:#ffffff;">${esc(heading)}</td></tr>`,
    `<tr><td style="padding:0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;"><tr>${kpiHtml}</tr></table></td></tr>`,
    '</table>',
    `<p style="margin:12px 0 0 0;font-size:11px;color:${MUTE};">Sent automatically, please do not reply</p>`,
    '</td></tr></table>',
  ].join('\n');

  const text = [
    heading,
    '',
    ...cells.map(([name, value, unit]) => `${name} : ${value} ${unit}`),
    '',
    'Sent automatically, please do not reply',
  ].join('\n');

  return { subject, html, text };
}

// The block of jobs.salesTarget in the config (undefined when the owner has not added it yet)
function readJobConfig() {
  try {
    return loadConfig().jobs[id];
  } catch {
    return undefined;
  }
}

function thaiNow() {
  const now = thaiClock(new Date());
  return { ...now, hhmm: `${String(Math.floor(now.minutes / 60)).padStart(2, '0')}:${String(now.minutes % 60).padStart(2, '0')}` };
}

/**
 * @param {{ jobConfig: object, allowedDomains: string[], dateThai: string, report?: Function, test?: boolean, dryRun?: boolean,
 *           overrides?: object, mode?: 'schedule'|'mail'|'save'|'both' }} ctx
 *   Scheduled run = mode 'schedule' (the default) without test or dryRun. Only that run skips a day that is not a Friday; the manual
 *   button (mode 'mail') and the test mail send on any day. mode 'save' does nothing: this job has no database save.
 * @returns {Promise<{ status: 'ok'|'skipped'|'dry-run', message: string, email?: object, recipientLists: object, recipientResults?: object[], data?: object }>}
 *   Throws when the run failed and may be retried.
 */
async function run({ jobConfig, allowedDomains, dateThai, report = () => {}, test = false, dryRun = false, overrides = {}, mode = 'schedule' }) {
  const noRecipients = { to: [], cc: [], bcc: [] };
  if (mode === 'save') return { status: 'skipped', message: 'This job has no database save', recipientLists: noRecipients };
  // Not a Friday: nothing to do, and a recipient typo must not make the run retry on the other six days
  if (mode === 'schedule' && !test && !dryRun && !isFriday(dateThai)) {
    return { status: 'skipped', message: `Not a Friday (${dateThai}), no mail`, recipientLists: noRecipients };
  }
  const recipientLists = resolveRecipients({ ...jobConfig, ...overrides }, allowedDomains);

  const target = readTarget(jobConfig, dateThai);
  if (!target.ok) return { status: 'skipped', message: `${target.message}, no mail`, recipientLists };

  report('read', 'active');
  const sales = await readMonthSales({ dateThai }); // a throw here leaves "read" as the failed step
  const figures = evaluate(target.target, sales.achieved);
  report('read', 'done');

  const data = { sales: { month: target.month, ...figures, from: sales.from, to: sales.to } };
  const email = buildEmail({ dateThai, figures }, { test });
  if (dryRun) {
    return { status: 'dry-run', message: `Achieved ${money(figures.achieved)} $ of ${money(figures.target)} $ (not sent)`, email, recipientLists, data };
  }

  report('send', 'active');
  const result = await sendMail({ ...recipientLists, subject: email.subject, html: email.html, text: email.text, fromName: jobConfig.fromName });
  report('send', 'done');

  // Nothing accepted -> failure (safe to retry). Some accepted -> the mail went out, never retry (would duplicate).
  if (!result.accepted.length) {
    report('accepted', 'failed');
    throw new Error(`Mail server rejected every address: ${result.rejected.join(', ')}`);
  }
  report('accepted', 'done');

  const accepted = new Set(result.accepted.map((a) => a.toLowerCase()));
  const recipientResults = ['to', 'cc', 'bcc'].flatMap((field) =>
    recipientLists[field].map((address) => ({ address, field, result: accepted.has(address) ? 'accepted' : 'rejected' })));
  const warning = result.rejected.length ? ` | rejected: ${result.rejected.join(', ')}` : '';
  return {
    status: 'ok',
    message: `Achieved ${money(figures.achieved)} $ of ${money(figures.target)} $ (${whole(figures.percent)} %), sent to ${result.accepted.length} address(es)${warning}`,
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
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(email.subject)}</title><style>body{margin:0;padding:16px;background:#ffffff;}</style></head><body>${email.html}</body></html>`;
  return { subject: email.subject, html, nowThai: now.hhmm, chartCount: 0 };
}

module.exports = { id, label, steps, runDays: [FRIDAY], run, buildEmail, peek, preview, isFriday, formatDay, formatPeriod, SUBJECT_PREFIX };
