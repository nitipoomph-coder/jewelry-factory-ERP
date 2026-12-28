/**
 * Job: Exchange Rate mail, once a month on the day and at the time in config/autoJobs.json -> jobs.exchangeRate.dayOfMonth / .time.
 *
 * Shows the month's rates of the Item Cost program (CostDB.dbo.ExchangeRate, baht per 1 unit, see services/exchangeRateService.js):
 * a one-row table of the five currencies (USD, EUR, RMB, HKD, TWD), a big USD - THB chart of this year against last year, and one small
 * chart of the same kind for each of the other four currencies (layout from the owner's sketch, 2026-12-25).
 * Data boundary: database SELECT on one table only + email. This job never writes to the database. No customers appear in this mail.
 * Rules: the scheduled run sends only on jobs.exchangeRate.dayOfMonth (runDates, see jobs/runDays.js; 1-28, read from the config every time,
 * so a change needs no restart; missing or not valid = the job never runs and the page says so).
 * When the month's row is not keyed yet, the run fails and is retried (retryEveryMinutes, up to giveUpAfterMinutes), so a rate keyed
 * a little later still goes out. A month with some currencies not keyed shows "-" for them.
 * A manual send (Run now) and the test mail work on any day, with the month of that day.
 * A test mail (test: true) is the same mail as the real one, sent only to the test address (jobConfig.recipientsFor).
 * Colours: jobs/mailTheme.js (REPORT for the mail, FX_CHART for the chart images).
 */
const { readRates, yearSeries, rateText, CURRENCIES } = require('../services/exchangeRateService');
const { renderYearChart } = require('../services/exchangeRateChart');
const { readJobConfig: readConfigBlock, recipientsFor, noRecipients } = require('./jobConfig');
const { MONTHS_LONG, MONTHS_SHORT, thaiNow } = require('./thaiTime');
const { isRunDay } = require('./runDays');
const { esc } = require('./mailFormat');
const { REPORT, FOOTER_TEXT, reportMail, titleBand, previewPage } = require('./mailTheme');
const { sendJobMail } = require('./sendJobMail');

// ---- Easy to edit: words and sizes of the mail -------------------------------------------------------------
const SUBJECT_PREFIX = 'Exchange Rate'; // the mail adds the month after it: "Exchange Rate January 2027"
const MAIN_CHART = { width: 640, plotHeight: 200 }; // USD - THB, every point of both years carries its value
const SMALL_CHART = { width: 310, plotHeight: 110 }; // the four small charts, two per row; only the latest value is written
const AXIS_TITLE = 'THB per 1'; // big chart only, the currency is added after it: "THB per 1 USD"
const PAIR_SUFFIX = '-THB'; // table heading of a currency: its code and this, "USD-THB" (owner's picture, 2026-12-28)
const CARD_WIDTH = 680; // the whole mail card (px): MAIN_CHART.width + 2 x 20px side padding
// -------------------------------------------------------------------------------------------------------------

const id = 'exchangeRate';
const label = 'Exchange Rate Mail';
// Steps shown on the Auto Jobs page after the automatic "Scheduled time" step
const steps = [
  { key: 'read', label: 'Read rates' },
  { key: 'send', label: 'Send mail' },
  { key: 'accepted', label: 'Mail server accepted' },
];

// The block of jobs.exchangeRate in the config (undefined when the owner has not added it yet)
const readJobConfig = () => readConfigBlock(id);

// The day of the month comes from the config each time (jobs/runDays.js checks it: 1-28, anything else = the job never runs)
const runDates = () => {
  const cfg = readJobConfig();
  return [cfg ? cfg.dayOfMonth : undefined];
};

// '2027-01' -> 'January 2027' (subject); '2027-01' -> 'Jan27' (rate table, as in the owner's sketch); 2027 -> '27' (chart lines)
const monthLong = (month) => `${MONTHS_LONG[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
const monthShort = (month) => `${MONTHS_SHORT[Number(month.slice(5, 7)) - 1]}${month.slice(2, 4)}`;
const yearShort = (year) => String(year).slice(-2);

/**
 * The rates of the send month, or an Error message when the month is not keyed yet (no row, or every currency 0 / empty).
 * @returns {{ ok: true, rates: Record<string, number|null> } | { ok: false, message: string }}
 */
function monthRates(read) {
  const row = read.months.get(read.month);
  if (!row || CURRENCIES.every((c) => row.rates[c.code] === null)) {
    return { ok: false, message: `The rate of ${monthLong(read.month)} is not in the Item Cost table (CostDB.dbo.ExchangeRate) yet` };
  }
  return { ok: true, rates: row.rates };
}

/**
 * The chart images (PNG): USD big, the other four small. A currency with no keyed month in either year has no chart.
 * @returns {{ code: string, cid: string, file: string, png: Buffer, width: number }[]}
 */
function buildCharts(read) {
  const charts = [];
  for (const [i, c] of CURRENCIES.entries()) {
    const size = i === 0 ? MAIN_CHART : SMALL_CHART;
    const png = renderYearChart({
      thisYear: { label: yearShort(read.year), values: yearSeries(read.months, read.year, c.code) },
      lastYear: { label: yearShort(read.year - 1), values: yearSeries(read.months, read.year - 1, c.code) },
      width: size.width,
      plotHeight: size.plotHeight,
      allValues: i === 0,
      axisTitle: i === 0 ? `${AXIS_TITLE} ${c.code}` : '', // the small charts have the "EUR - THB" heading, no room for more
    });
    if (png) charts.push({ code: c.code, cid: `fx-${c.code.toLowerCase()}@cll`, file: `${c.code}-THB.png`, png, width: size.width });
  }
  return charts;
}

const cellStyle = `padding:8px 10px;border:1px solid ${REPORT.BORDER};`;

// One chart block: the "USD - THB" title and the image (or a line saying there is no data)
function chartBlock(code, chart) {
  const title = `<div style="font-size:15px;font-weight:bold;color:${REPORT.HEADING};padding-bottom:4px;">${esc(code)} - THB</div>`;
  if (!chart) return `${title}<div style="font-size:12px;color:${REPORT.TEXT_MUTED};">No rate keyed in these two years</div>`;
  return `${title}<img src="cid:${chart.cid}" width="${chart.width}" alt="${esc(code)} - THB by month, this year and last year" style="display:block;width:100%;max-width:${chart.width}px;height:auto;border:0;">`;
}

/**
 * @param {{ month: string, rates: Record<string, number|null>, charts?: object[] }} data
 *   month 'YYYY-MM' of the mail; rates of that month (null = not keyed); charts from buildCharts (none = the mail has the table only)
 * @returns {{ subject: string, html: string, text: string, attachments: object[] }}
 */
function buildEmail({ month, rates, charts = [] }) {
  const subject = `${SUBJECT_PREFIX} ${monthLong(month)}`;
  const chartOf = (code) => charts.find((c) => c.code === code);

  // The rate table: one heading row, one row for the month (sketch: "Jan27 | ...")
  const headStyle = `${cellStyle}background:${REPORT.LIST_HEAD_BG};`;
  const head = [`<th align="left" style="${headStyle}">Month</th>`,
    ...CURRENCIES.map((c) => `<th align="center" style="${headStyle}">${c.code}${PAIR_SUFFIX}</th>`)].join('');
  const row = [`<td style="${cellStyle}font-weight:bold;color:${REPORT.HEADING};">${monthShort(month)}</td>`,
    ...CURRENCIES.map((c) => `<td align="center" style="${cellStyle}font-weight:bold;color:${REPORT.NUMBER};">${rateText(rates[c.code])}</td>`)].join('');
  const table = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;font-size:14px;color:${REPORT.TEXT};"><tr>${head}</tr><tr>${row}</tr></table>`;

  const parts = [
    `<table role="presentation" width="${CARD_WIDTH}" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;border:1px solid ${REPORT.BORDER};">`,
    titleBand(subject),
    `<tr><td style="padding:14px 20px 4px 20px;">${table}</td></tr>`,
  ];
  if (charts.length) {
    const [main, ...rest] = CURRENCIES.map((c) => c.code);
    parts.push(`<tr><td style="padding:16px 20px 4px 20px;">${chartBlock(main, chartOf(main))}</td></tr>`);
    // The four small charts, two per row
    for (let i = 0; i < rest.length; i += 2) {
      const cells = rest.slice(i, i + 2).map((code) => `<td width="50%" valign="top" style="padding:12px 10px 8px 0;">${chartBlock(code, chartOf(code))}</td>`).join('');
      parts.push(`<tr><td style="padding:0 10px 0 20px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;"><tr>${cells}</tr></table></td></tr>`);
    }
    parts.push('<tr><td style="padding:0 0 12px 0;"></td></tr>');
  }
  parts.push('</table>');
  const html = reportMail(parts);

  const text = [
    subject,
    '',
    ...CURRENCIES.map((c) => `${c.code}${PAIR_SUFFIX} : ${rateText(rates[c.code])}`),
    '',
    FOOTER_TEXT,
  ].join('\n');

  const attachments = charts.map((c) => ({ filename: c.file, content: c.png, cid: c.cid, contentType: 'image/png', contentDisposition: 'inline' }));
  return { subject, html, text, attachments };
}

// Charts are extra: a drawing problem must not stop the rate mail
function chartsOrNone(read) {
  try {
    return { charts: buildCharts(read), note: '' };
  } catch (err) {
    console.warn(`⚠️ [AUTO JOBS] exchange rate charts skipped: ${err.message}`);
    return { charts: [], note: ' | charts skipped: could not draw them' };
  }
}

/**
 * @param {{ jobConfig: object, allowedDomains: string[], dateThai: string, report?: Function, test?: boolean, dryRun?: boolean,
 *           overrides?: object, mode?: 'schedule'|'mail'|'save'|'both' }} ctx
 *   Scheduled run = mode 'schedule' (the default) without test or dryRun. Only that run skips a day that is not the day of the month;
 *   the manual button (mode 'mail') and the test mail send on any day. mode 'save' does nothing: this job has no database save.
 * @returns {Promise<{ status: 'ok'|'skipped'|'dry-run', message: string, email?: object, recipientLists: object, recipientResults?: object[], data?: object }>}
 *   Throws when the run failed and may be retried (also when the month is not keyed yet).
 */
async function run({ jobConfig, allowedDomains, dateThai, report = () => {}, test = false, dryRun = false, overrides = {}, mode = 'schedule' }) {
  if (mode === 'save') return { status: 'skipped', message: 'This job has no database save', recipientLists: noRecipients() };
  if (mode === 'schedule' && !test && !dryRun && !isRunDay({ id, runDates }, dateThai)) {
    return { status: 'skipped', message: `Not the day of the month in the config (${dateThai}), no mail`, recipientLists: noRecipients() };
  }
  const recipientLists = recipientsFor({ jobConfig, overrides, test, allowedDomains });

  report('read', 'active');
  const read = await readRates({ dateThai }); // a throw here leaves "read" as the failed step
  const current = monthRates(read);
  if (!current.ok) throw new Error(current.message);
  report('read', 'done');

  const { charts, note } = chartsOrNone(read);
  const email = buildEmail({ month: read.month, rates: current.rates, charts });
  // Saved with the round; not "summary" (the page reads that one as the Approve Date figures)
  const data = { rates: { month: read.month, ...current.rates } };
  const usd = `USD ${rateText(current.rates.USD)}`;
  if (dryRun) return { status: 'dry-run', message: `${monthLong(read.month)}: ${usd} (not sent)${note}`, email, recipientLists, data };

  // Throws when nothing was accepted (safe to retry); once any address accepted, the mail is out and is never sent again
  const sent = await sendJobMail({ lists: recipientLists, email, fromName: jobConfig.fromName, report });
  return {
    status: 'ok',
    message: `${monthLong(read.month)}: ${usd}, sent to ${sent.acceptedCount} address(es)${sent.warning}${note}`,
    recipientLists,
    recipientResults: sent.recipientResults,
    data,
  };
}

/** What a manual mail would carry today: the month and its rates. Read only; a problem is reported in `error`, never thrown. */
async function peek() {
  const now = thaiNow();
  const result = { dateThai: now.date, nowThai: now.hhmm, month: now.date.slice(0, 7), rates: null, error: null };
  try {
    const current = monthRates(await readRates({ dateThai: now.date }));
    if (current.ok) result.rates = current.rates;
    else result.error = current.message;
  } catch (err) {
    result.error = 'Could not read the rates from the database';
    console.warn(`⚠️ [AUTO JOBS] exchange rate peek: ${err.message}`);
  }
  return result;
}

/** The mail as it would be sent now (Preview button). Read only; the chart images are embedded (data URIs) so a browser shows them. */
async function preview() {
  const now = thaiNow();
  const read = await readRates({ dateThai: now.date });
  const current = monthRates(read);
  if (!current.ok) throw new Error(current.message);
  const { charts } = chartsOrNone(read);
  const email = buildEmail({ month: read.month, rates: current.rates, charts });
  let body = email.html;
  for (const file of email.attachments) body = body.split(`cid:${file.cid}`).join(`data:image/png;base64,${Buffer.from(file.content).toString('base64')}`);
  return { subject: email.subject, html: previewPage(email.subject, body), nowThai: now.hhmm, chartCount: charts.length };
}

module.exports = { id, label, steps, runDates, run, buildEmail, buildCharts, monthRates, peek, preview, SUBJECT_PREFIX };
