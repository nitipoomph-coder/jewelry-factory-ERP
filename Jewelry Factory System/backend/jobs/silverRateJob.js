/**
 * Job: Silver rate mail (08:00 Thailand time by default; jobs.silverRate.time = send time, priceTime = the Thai hour of the price).
 *
 * Reads the silver price at priceTime (default 08:00 TH) from Kitco and emails it to the recipients in
 * config/autoJobs.json -> jobs.silverRate (to / cc / bcc).
 * Also draws the 1 Week / this month / 1 Year silver charts (London Fix, last entry of each day) from CostDB.dbo.Info_UpMatCurr.
 * Data boundary: Kitco read + database SELECT + email. The ONLY database write is the optional "Save rate to database" step
 * (services/silverRateDbService.js): off unless jobs.silverRate.dbWrite.enabled is true, ITSP only, real runs only (08:00 scheduler or the manual buttons, never test mail or dry-run).
 * If the chart data cannot be read, the mail is still sent without the charts. If the database save fails, the mail is still sent.
 * Weekends (Thai date) are skipped because the market is closed.
 */
const { getSilverAtThai, getSilverLatest, todayThai } = require('../services/silverPriceService');
const { sendMail } = require('../services/mailService');
const { getLondonFixHistory, shiftDay } = require('../services/silverHistoryService');
const { recordSilverRate, readDbWriteConfig, readDayRows } = require('../services/silverRateDbService');
const { renderSilverChart, lastWeekdays, WEEK_DAYS } = require('../services/chartImage');
const { resolveRecipients, readPriceTime } = require('./jobConfig');

const id = 'silverRate';
const label = 'Silver Rate Mail';
// Steps shown on the Auto Jobs page after the automatic "Scheduled time" step
const steps = [
  { key: 'price', label: 'Read Kitco price' },
  { key: 'save', label: 'Save rate to database' },
  { key: 'send', label: 'Send mail' },
  { key: 'accepted', label: 'Mail server accepted' },
];

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// "2026-12-11" -> "Dec 11, 2026 08:00 Thailand Time" (the scheduled run reads the priceTime bar, 08:00 by default; a manual run passes the current time)
function formatThaiStamp(dateThai, time = '08:00') {
  const [year, month, day] = dateThai.split('-');
  return `${MONTHS[Number(month) - 1]} ${day}, ${year} ${time} Thailand Time`;
}

// "2026-12-16", "16:31" -> "16/12/2026 04:31 PM" (headline above the mail card)
function formatHeading(dateThai, time = '08:00') {
  const [year, month, day] = dateThai.split('-');
  const [hour, minute] = time.split(':').map(Number);
  const hour12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${day}/${month}/${year} ${String(hour12).padStart(2, '0')}:${String(minute).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`;
}

function money(value) {
  return value.toFixed(2);
}

// "2026-09-21" -> "Sep 21, 2026"
function formatDay(day) {
  return `${MONTHS[Number(day.slice(5, 7)) - 1]} ${Number(day.slice(8, 10))}, ${day.slice(0, 4)}`;
}

// Whole-cent arithmetic so every unit is rounded once, from the price shown in the mail.
function formatCents(cents) {
  return (cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// Units per troy ounce (Kitco's unit list): gram, kilo, pennyweight (20 per oz), tola (11.6638 g)
function unitRows(open) {
  const cents = Math.round(open * 100);
  return [
    ['Ounce', formatCents(cents)],
    ['Gram', formatCents(Math.round(cents / 31.1034768))],
    ['Kilo', formatCents(Math.round(cents * 32.1507466))],
    ['Pennyweight', formatCents(Math.round(cents / 20))],
    ['Tola', formatCents(Math.round(cents * 0.375))],
  ];
}

function signed(value) {
  return `${value > 0 ? '+' : value < 0 ? '-' : ''}${Math.abs(value).toFixed(2)}`;
}

// "-0.13 (-0.30%)" with its colour, or null when there is no previous trading day to compare with
function changeView(price) {
  if (price.change === null || price.changePercent === null) return null;
  const text = `${signed(price.change)} (${signed(price.changePercent)}%)`;
  const color = price.change > 0 ? '#067647' : price.change < 0 ? '#b42318' : '#5b6270';
  return { text, color };
}

function isWeekend(dateThai) {
  const day = new Date(`${dateThai}T00:00:00Z`).getUTCDay();
  return day === 0 || day === 6;
}

// Mail card widths (px): the price column, the chart column, and the one-column fallback without charts
const LEFT_WIDTH = 342;
const RIGHT_WIDTH = 640; // wide enough for the month chart to show every day number 1-31 on one row
const SINGLE_WIDTH = 480;

// Blue for the chart titles; the chart line uses the same value (LINE in services/chartImage.js)
const BLUE = '#1b4f9c';

// column: where the chart sits in the card. width: image width = column width minus its 20px side padding.
// '1 Week Silver' is the last 7 Mon-Fri dates with data (no weekend slots).
// 'month' = the calendar month of the latest data day, day 1 to its last day (title like 'Dec 2026 Silver').
const CHART_SPECS = [
  { cid: 'silver-1week@cll', file: 'silver-1-week.png', title: '1 Week Silver', mode: 'weekdays', column: 'left', width: LEFT_WIDTH - 40, plotHeight: 110 },
  { cid: 'silver-month@cll', file: 'silver-month.png', mode: 'month', column: 'right', width: RIGHT_WIDTH - 40, plotHeight: 144 },
  { cid: 'silver-1year@cll', file: 'silver-1-year.png', title: '1 Year Silver', spanDays: 365, mode: 'months', column: 'right', width: RIGHT_WIDTH - 40, plotHeight: 144 },
];

// One chart per spec from the London Fix history (SELECT only). Returns [] when the table has no rows.
async function buildCharts(dateThai) {
  const history = await getLondonFixHistory(dateThai);
  if (!history) return [];
  const monthStart = `${history.lastDay.slice(0, 8)}01`;
  const monthTitle = `${MONTHS[Number(history.lastDay.slice(5, 7)) - 1]} ${history.lastDay.slice(0, 4)} Silver`;
  return CHART_SPECS.map((spec) => {
    const inWindow = spec.mode === 'weekdays'
      ? new Set(lastWeekdays(history.lastDay, WEEK_DAYS))
      : null;
    const startDay = inWindow ? null : spec.mode === 'month' ? monthStart : shiftDay(history.lastDay, -(spec.spanDays - 1));
    const values = history.days.filter((d) => (inWindow ? inWindow.has(d.day) : d.day >= startDay)).map((d) => d.value);
    if (!values.length) return null; // e.g. no data in the last 7 weekdays: skip that chart only
    return {
      ...spec,
      title: spec.title || monthTitle,
      png: renderSilverChart({ days: history.days, lastDay: history.lastDay, spanDays: spec.spanDays, mode: spec.mode, width: spec.width, plotHeight: spec.plotHeight }),
      lastDay: history.lastDay,
      first: values[0],
      last: values[values.length - 1],
    };
  }).filter(Boolean);
}

const FONT = "font-family:'Segoe UI',Arial,Helvetica,sans-serif;";
const MUTED = 'color:#5b6270;';
const LINE = 'border-top:1px solid #e6e8ec;';

function buildEmail(price, { test = false, charts = [] } = {}) {
  const stamp = formatThaiStamp(price.dateThai, price.timeThai);
  const heading = formatHeading(price.dateThai, price.timeThai);
  const units = unitRows(price.open);
  const change = changeView(price);
  const subject = `${test ? '[TEST] ' : ''}FW: Silver Rate : ${stamp.replace(' Thailand Time', ' (TH)')} - ${money(price.open)} USD/Oz`;

  const changeHtml = change
    ? `<tr><td style="padding:10px 0 0 0;font-size:16px;font-weight:bold;white-space:nowrap;color:${change.color};">${change.text}</td></tr>`
    : '';
  // Number is the thing readers look for: bold ink on the right, quiet grey label on the left
  const unitHtml = units.map(([label, value], i) => {
    const top = i === 0 ? 12 : 4;
    const bottom = i === units.length - 1 ? 12 : 4;
    return `<tr><td style="padding:${top}px 0 ${bottom}px 0;${MUTED}">${label}</td><td align="right" style="padding:${top}px 0 ${bottom}px 0;font-weight:bold;color:#1a1a1a;">${value}</td></tr>`;
  }).join('\n');
  // Chart blocks: the week chart sits under the unit table (left column), the others in the right column.
  // The card is two columns wide when there are right-column charts, one column otherwise.
  const leftCharts = charts.filter((c) => c.column === 'left');
  const rightCharts = charts.filter((c) => c.column === 'right');
  const wide = rightCharts.length > 0;
  const chartRows = (c, { top, divider }) => {
    const alt = `${c.title}: London Fix ${money(c.first)} to ${money(c.last)}, latest data ${formatDay(c.lastDay)}`;
    return [
      `<tr><td style="padding:${top}px 20px 0 20px;${divider ? LINE : ''}font-size:16px;font-weight:bold;color:${BLUE};">${c.title}</td></tr>`,
      `<tr><td style="padding:10px 20px 14px 20px;"><img src="cid:${c.cid}" width="${c.width}" alt="${alt}" style="display:block;width:100%;max-width:${c.width}px;height:auto;border:0;"></td></tr>`,
    ].join('\n');
  };
  const leftChartHtml = leftCharts.map((c) => chartRows(c, { top: 16, divider: true })).join('\n');
  const chartHtml = rightCharts.map((c, i) => chartRows(c, { top: i === 0 ? 20 : 4, divider: false })).join('\n');
  const attachments = charts.map((c) => ({ filename: c.file, content: c.png, cid: c.cid, contentType: 'image/png', contentDisposition: 'inline' }));

  // Hidden first line: what the inbox list shows next to the subject
  const preheader = `${money(price.open)} USD/oz${change ? `, ${change.text}` : ''}${'&nbsp;&zwnj;'.repeat(40)}`;

  const leftWidth = wide ? LEFT_WIDTH : SINGLE_WIDTH;
  const columnsWidth = wide ? LEFT_WIDTH + RIGHT_WIDTH : SINGLE_WIDTH;
  const cardWidth = columnsWidth + 4; // room for the card border so the columns never wrap by a pixel
  const leftColumn = [
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;${FONT}color:#1a1a1a;">`,
    `<tr><td style="padding:20px 20px 0 20px;font-size:22px;font-weight:bold;">Live Silver Price</td></tr>`,
    `<tr><td style="padding:4px 20px 12px 20px;font-size:14px;color:#1a1a1a;">${stamp}</td></tr>`,
    `<tr><td style="padding:0 20px;${LINE}">`,
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>',
    `<td valign="middle" style="padding:16px 0;"><table role="presentation" cellpadding="0" cellspacing="0" border="0">`,
    `<tr><td style="font-size:14px;${MUTED}">Silver</td></tr>`,
    `<tr><td style="padding:4px 0 0 0;font-size:12px;${MUTED}">USD per ounce</td></tr>`,
    changeHtml,
    '</table></td>',
    `<td valign="middle" align="right" style="padding:16px 0;font-size:64px;line-height:72px;font-weight:bold;white-space:nowrap;color:#1a1a1a;">${money(price.open)}</td>`,
    '</tr></table>',
    '</td></tr>',
    `<tr><td style="padding:0 20px 8px 20px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="${LINE}font-size:14px;">`,
    unitHtml,
    '</table></td></tr>',
    leftChartHtml,
    '</table>',
  ].join('\n');
  const rightColumn = wide
    ? [
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;${FONT}color:#1a1a1a;">`,
      chartHtml,
      '<tr><td style="height:20px;font-size:0;line-height:0;">&nbsp;</td></tr>',
      '</table>',
    ].join('\n')
    : '';

  // Two inline-block columns: side by side on a wide screen, stacked on a phone. Outlook desktop (Word engine)
  // ignores inline-block and max-width, so it gets the same columns as a fixed-width table.
  const column = (width, content) => `<div style="display:inline-block;vertical-align:top;width:100%;max-width:${width}px;font-size:14px;line-height:normal;">${content}</div>`;
  const html = [
    `<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;color:#ffffff;">${preheader}</div>`,
    `<!--[if mso]><table role="presentation" width="${cardWidth}" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->`,
    `<div style="max-width:${cardWidth}px;">`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;${FONT}color:#1a1a1a;">`,
    `<tr><td style="padding:0 0 12px 0;font-size:30px;line-height:36px;font-weight:bold;">${heading}</td></tr>`,
    '</table>',
    // Rounded corners show in most clients; Outlook desktop keeps square corners
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background:#ffffff;border:1px solid #dcdfe4;border-collapse:separate;border-spacing:0;border-radius:8px;">`,
    '<tr><td style="font-size:0;line-height:0;">',
    `<!--[if mso]><table role="presentation" width="${columnsWidth}" cellpadding="0" cellspacing="0" border="0"><tr><td width="${leftWidth}" valign="top"><![endif]-->`,
    column(leftWidth, leftColumn),
    wide ? `<!--[if mso]></td><td width="${RIGHT_WIDTH}" valign="top"><![endif]-->` : '',
    wide ? column(RIGHT_WIDTH, rightColumn) : '',
    '<!--[if mso]></td></tr></table><![endif]-->',
    '</td></tr>',
    // Footer: one full-width row under both columns, one line
    `<tr><td style="padding:12px 20px 16px 20px;${LINE}font-size:12px;${MUTED}${FONT}">Source: Kitco &middot; Sent automatically, please do not reply</td></tr>`,
    '</table>',
    '</div>',
    '<!--[if mso]></td></tr></table><![endif]-->',
  ].filter(Boolean).join('\n');

  const labelWidth = Math.max(...units.map(([label]) => label.length));
  const valueWidth = Math.max(...units.map(([, value]) => value.length));
  const text = [
    heading,
    'Live Silver Price',
    stamp,
    '',
    `Silver (USD per ounce): ${money(price.open)}`,
    change ? `Change: ${change.text}` : null,
    '',
    ...units.map(([label, value]) => `${label.padEnd(labelWidth)}  ${value.padStart(valueWidth)}`),
    '',
    ...charts.map((c) => `${c.title} (London Fix, USD per ounce): ${money(c.first)} -> ${money(c.last)}, latest data ${formatDay(c.lastDay)}`),
    charts.length ? '' : null,
    'Source: Kitco - Sent automatically, please do not reply',
  ].filter((line) => line !== null).join('\n');

  return { subject, html, text, attachments };
}

/**
 * @param {{ jobConfig: object, allowedDomains: string[], dateThai: string, report?: (stepKey: string, state: 'active'|'done'|'failed') => void,
 *           test?: boolean, dryRun?: boolean, overrides?: { to?: any, cc?: any, bcc?: any },
 *           mode?: 'schedule'|'mail'|'save'|'both' }} ctx
 *   mode: 'schedule' (default) = the priceTime price (08:00 by default), save (if enabled) + mail. The other modes are the manual buttons on the Auto Jobs
 *   page: they use the Kitco price of the CURRENT hour and the current Thai time; 'mail' sends only, 'save' saves only
 *   (it needs dbWrite.enabled), 'both' does both. A manual save ignores a row that the day already has (adds one more row, like staff re-keying when the rate moves);
 *   the 08:00 run still skips when the day already has a row.
 * @returns {Promise<{ status: 'ok'|'skipped'|'dry-run', message: string, price?: object, email?: object,
 *           recipientLists: { to: string[], cc: string[], bcc: string[] }, recipientResults?: object[], data?: object }>}
 *   Throws when the run failed and may be retried.
 */
async function run({ jobConfig, allowedDomains, dateThai, report = () => {}, test = false, dryRun = false, overrides = {}, mode = 'schedule' }) {
  const manual = mode !== 'schedule';
  const wantSave = mode !== 'mail';
  const wantMail = mode !== 'save';
  const saveOnly = !wantMail && wantSave;
  const force = manual; // only the manual buttons may add a second row for the day
  // Only a run that sends mail needs recipients; the "Save to database" button does not
  const recipientLists = wantMail ? resolveRecipients({ ...jobConfig, ...overrides }, allowedDomains) : { to: [], cc: [], bcc: [] };

  if (isWeekend(dateThai)) {
    return { status: 'skipped', message: `Weekend (${dateThai}), Kitco market closed`, recipientLists };
  }

  report('price', 'active');
  const price = manual ? await getSilverLatest() : await getSilverAtThai(dateThai, readPriceTime(jobConfig)); // a throw here leaves "price" as the failed step
  if (manual) dateThai = price.dateThai;
  report('price', 'done');

  // Optional database save (real runs only: scheduler or manual button). A problem here never stops the mail.
  // It runs before the charts so the charts already include today's row.
  let saveNote = '';
  let saveResult = null;
  if (!test && !dryRun && wantSave) {
    let wanted = false;
    try { wanted = readDbWriteConfig(jobConfig).enabled; } catch (err) { saveNote = ` | database save skipped: ${err.message}`; }
    if (!wanted) {
      report('save', 'skipped');
      if (saveOnly) {
        return { status: 'skipped', message: 'Database save is off (dbWrite.enabled is not true in config/autoJobs.json)', price, recipientLists };
      }
    } else {
      report('save', 'active');
      try {
        const saved = await recordSilverRate({ dateThai, londonFix: price.open, jobConfig, force });
        saveResult = saved;
        saveNote = ` | database ${saved.message}`;
        report('save', saved.status === 'saved' ? 'done' : 'skipped');
      } catch (err) {
        console.warn(`⚠️ [AUTO JOBS] silver rate database save failed: ${err.message}`);
        saveNote = ` | database save failed: ${err.message}`;
        report('save', 'failed');
        if (saveOnly) throw new Error(`Database save failed: ${err.message}`);
      }
    }
  }

  // Save only (manual button): no charts, no mail
  if (!wantMail) {
    return { status: saveResult && saveResult.status === 'saved' ? 'ok' : 'skipped', message: `Silver ${money(price.open)} USD/Oz${saveNote}`, price, save: saveResult, recipientLists };
  }

  // Charts are extra: a database or image problem must not stop the price mail
  let charts = [];
  let chartNote = '';
  try {
    charts = await buildCharts(dateThai);
    if (!charts.length) chartNote = ' | charts skipped: no history rows';
  } catch (err) {
    console.warn(`⚠️ [AUTO JOBS] silver charts skipped: ${err.message}`);
    chartNote = ' | charts skipped: could not read history';
  }
  const email = buildEmail(price, { test, charts });

  if (dryRun) {
    return { status: 'dry-run', message: `Price ${money(price.open)} USD/Oz (not sent)${chartNote}`, price, email, recipientLists };
  }

  report('send', 'active');
  const result = await sendMail({ ...recipientLists, subject: email.subject, html: email.html, text: email.text, attachments: email.attachments, fromName: jobConfig.fromName });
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
    message: `Silver ${money(price.open)} USD/Oz sent to ${result.accepted.length} address(es)${warning}${saveNote}${chartNote}`,
    price,
    recipientLists,
    recipientResults,
    save: saveResult,
    data: { price: price.open },
  };
}

/**
 * What the Auto Jobs page shows next to the manual buttons: the latest Kitco price (`price`, the one a manual run uses) with the
 * current hour bar's open/high/low/close, and today's rows in the
 * database, so the two can be compared by eye. Read only. A Kitco or database problem is reported, never thrown.
 */
async function peek() {
  const result = { nowThai: null, kitco: null, kitcoError: null, rows: [], rowsError: null };
  const dateThai = todayThai();
  result.dateThai = dateThai;
  try {
    const price = await getSilverLatest();
    result.nowThai = price.timeThai;
    result.kitco = {
      barStampUtc: price.barStampUtc, price: price.open, open: price.barOpen, high: price.high, low: price.low, close: price.close, partial: price.partial,
      previousDateThai: price.previousDateThai, previousOpen: price.previousOpen, change: price.change, changePercent: price.changePercent,
    };
  } catch (err) {
    result.kitcoError = err.message;
  }
  try {
    result.rows = await readDayRows(dateThai);
  } catch (err) {
    result.rowsError = 'Could not read the database';
    console.warn(`⚠️ [AUTO JOBS] peek rows: ${err.message}`);
  }
  return result;
}

/**
 * The mail as it would be sent right now (latest Kitco price, charts from the database), for the Preview button on the Auto Jobs page.
 * Read only: nothing is sent, saved or written to the history, and no recipients are needed. The chart images are embedded in the page
 * (data URIs instead of cid attachments) so a browser can show them. Throws when there is no current Kitco price (weekend, market closed).
 */
async function preview() {
  const price = await getSilverLatest();
  let charts = [];
  try {
    charts = await buildCharts(price.dateThai);
  } catch (err) {
    console.warn(`⚠️ [AUTO JOBS] preview charts skipped: ${err.message}`);
  }
  const email = buildEmail(price, { charts });
  let body = email.html;
  for (const file of email.attachments) {
    body = body.split(`cid:${file.cid}`).join(`data:image/png;base64,${Buffer.from(file.content).toString('base64')}`);
  }
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${email.subject}</title><style>body{margin:0;padding:16px;background:#ffffff;}</style></head><body>${body}</body></html>`;
  return { subject: email.subject, html, nowThai: price.timeThai, chartCount: charts.length };
}

module.exports = { id, label, steps, run, buildEmail, peek, preview };
