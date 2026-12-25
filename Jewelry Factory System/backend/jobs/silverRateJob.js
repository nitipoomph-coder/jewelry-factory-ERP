/**
 * Job: Silver rate mail (08:00 Thailand time by default; jobs.silverRate.time = send time, priceTime = the Thai hour of the price).
 * Several rounds a day: jobs.silverRate.times, e.g. ["08:00", "09:00"] (a reader asked for both, 2026-12-23). See roundPlan below.
 *
 * Reads the silver price at priceTime (default 08:00 TH) from Kitco and emails it to the recipients in
 * config/autoJobs.json -> jobs.silverRate (to / cc / bcc).
 * Also draws the 1 Week / this month / 1 Year silver charts (London Fix, last entry of each day) from CostDB.dbo.Info_UpMatCurr.
 * Under the date headline the mail has a small baht table (a reader asked for it, 2026-12-23): Silver Spot Price (USD/Oz), Exchange Rate (THB/USD),
 * Silver Price (THB/KG) = price / 31.1 * rate * 1000. The rate is the Bangkok Bank Buying TT (services/bankRateService.js); with no rate the table is left out.
 * The table has an On/Off switch on the Auto Jobs page (jobs/silverMailOptions.js, on unless someone turned it off); off = no rate read, no table.
 * Data boundary: Kitco read + bank rate read + database SELECT + email. The ONLY database write is the optional "Save rate to database" step
 * (services/silverRateDbService.js): off unless jobs.silverRate.dbWrite.enabled is true, ITSP and CLLDBS only (CLAUDE.md exception 4), real runs only (08:00 scheduler or the manual buttons, never test mail or dry-run).
 * If the chart data cannot be read, the mail is still sent without the charts. If the database save fails, the mail is still sent.
 * Weekends (Thai date) are skipped because the market is closed. On a market holiday a later round (09:00) sends the price the
 * market stopped at, with a note in the mail (closedMarketPrice).
 * A manual button press that really did its work after the round time ends today's round (manualRunEndsRound below, used by jobs/scheduler.js runManual),
 * so the schedule does not send or save the same thing again. The press and the schedule share one lock.
 * A test mail (test: true) is the same mail as the real one, sent only to the test address (jobConfig.recipientsFor), with no database save.
 * Colours and fonts: jobs/mailTheme.js (SILVER).
 */
const { getSilverAtThai, getSilverLatest, fetchHourlyBars } = require('../services/silverPriceService');
const { getLondonFixHistory } = require('../services/silverHistoryService');
const { recordSilverRate, readDbWriteConfig, readDayRows } = require('../services/silverRateDbService');
const { getBblTtBuying, RATE_LABEL } = require('../services/bankRateService');
const { isBahtTableOn } = require('./silverMailOptions');
const { renderSilverChart, lastWeekdays, WEEK_DAYS } = require('../services/chartImage');
const { recipientsFor, noRecipients, readPriceTime } = require('./jobConfig');
const { MONTHS_SHORT, todayThai, addDays, monthStart, formatDayShort, clock12 } = require('./thaiTime');
const { isWeekend } = require('./runDays');
const { fixed2, whole, esc } = require('./mailFormat');
const { SILVER, FOOTER_TEXT, previewPage } = require('./mailTheme');
const { sendJobMail } = require('./sendJobMail');

const id = 'silverRate';
const label = 'Silver Rate Mail';
// Steps shown on the Auto Jobs page after the automatic "Scheduled time" step
const steps = [
  { key: 'price', label: 'Read Kitco price' },
  { key: 'save', label: 'Save rate to database' },
  { key: 'send', label: 'Send mail' },
  { key: 'accepted', label: 'Mail server accepted' },
];

// Start of the subject. The mail adds "<date> <time> (TH) - <price> USD/Oz" after it.
const SUBJECT_PREFIX = 'Silver Rate :';

// Shown at the top of the mail when the market is closed and the price is the one it stopped at
const CLOSED_NOTE = 'Market closed. Latest price shown.';
const CLOSED_FLAT_BARS = 3; // this many hourly bars in a row without any movement = no trading

// "2026-12-11" -> "Dec 11, 2026 08:00 Thailand Time" (the scheduled run reads the priceTime bar, 08:00 by default; a manual run passes the current time)
function formatThaiStamp(dateThai, time = '08:00') {
  const [year, month, day] = dateThai.split('-');
  return `${MONTHS_SHORT[Number(month) - 1]} ${day}, ${year} ${time} Thailand Time`;
}

// "2026-12-16", "16:31" -> "16/12/2026 04:31 PM" (headline above the mail card)
function formatHeading(dateThai, time = '08:00') {
  const [year, month, day] = dateThai.split('-');
  return `${day}/${month}/${year} ${clock12(time)}`;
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

// Baht table (a reader asked for it, 2026-12-23): THB per kilo = USD/oz / 31.1 * THB/USD * 1000, whole baht.
// 31.1 g per troy ounce on purpose: it is the number in the reader's own calculation (41.47 and 34.18 give 45,577).
// The exact 31.1035 would print 5 baht less, and a calculator on the numbers of the mail would never match.
const GRAMS_PER_OZ_BAHT_TABLE = 31.1;

// priceCents and rateCents are the numbers as PRINTED in the mail (two decimals), so the printed result matches a calculator on the printed numbers.
function bahtPerKilo(priceCents, rateCents) {
  return Math.round(priceCents / 100 / GRAMS_PER_OZ_BAHT_TABLE * (rateCents / 100) * 1000);
}

/**
 * The rows of the baht table and the line that names the source of the rate, or null when there is no rate (the table is then left out).
 * The price is the same number as the subject and the big number of the mail.
 * @param {{ open: number }} price
 * @param {{ rate: number, bankUpdatedAt?: string } | null} bank  from getBblTtBuying
 * @returns {{ rows: string[][], note: string } | null}
 */
function bahtTable(price, bank) {
  if (!bank) return null;
  const priceText = fixed2(price.open);
  const rateText = fixed2(bank.rate);
  const perKilo = bahtPerKilo(Math.round(Number(priceText) * 100), Math.round(Number(rateText) * 100));
  // The bank stamp reads "22/12/2026 15:55 (update 2)": keep the date and time only
  const stamp = String(bank.bankUpdatedAt || '').replace(/\s*\(.*\)\s*$/, '').trim();
  return {
    rows: [
      ['Silver Spot Price (USD/Oz)', priceText],
      ['Exchange Rate (THB/USD)', rateText],
      ['Silver Price (THB/KG)', whole(perKilo)],
    ],
    note: `Exchange rate: ${RATE_LABEL}${stamp && stamp !== 'unknown time' ? `, ${stamp}` : ''}`,
  };
}

function signed(value) {
  return `${value > 0 ? '+' : value < 0 ? '-' : ''}${Math.abs(value).toFixed(2)}`;
}

// "-0.13 (-0.30%)" with its colour, or null when there is no previous trading day to compare with
function changeView(price) {
  if (price.change === null || price.changePercent === null) return null;
  const text = `${signed(price.change)} (${signed(price.changePercent)}%)`;
  const color = price.change > 0 ? SILVER.UP : price.change < 0 ? SILVER.DOWN : SILVER.TEXT_MUTED;
  return { text, color };
}

// Mail card widths (px): the price column, the chart column, and the one-column fallback without charts
const LEFT_WIDTH = 342;
const RIGHT_WIDTH = 640; // wide enough for the month chart to show every day number 1-31 on one row
const SINGLE_WIDTH = 480;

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
  const firstOfMonth = monthStart(history.lastDay);
  const monthTitle = `${MONTHS_SHORT[Number(history.lastDay.slice(5, 7)) - 1]} ${history.lastDay.slice(0, 4)} Silver`;
  return CHART_SPECS.map((spec) => {
    const inWindow = spec.mode === 'weekdays'
      ? new Set(lastWeekdays(history.lastDay, WEEK_DAYS))
      : null;
    const startDay = inWindow ? null : spec.mode === 'month' ? firstOfMonth : addDays(history.lastDay, -(spec.spanDays - 1));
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

/**
 * The Bangkok Bank rate for the baht table. Never throws: a problem returns bank = null (the table is left out, the mail still goes out)
 * and a short note for the run message. The answer is cached for five minutes, so a run that also saves the rate reads the same value.
 * @returns {Promise<{ bank: { rate: number, bankUpdatedAt: string } | null, note: string }>}
 */
async function readBahtRate() {
  try {
    return { bank: await getBblTtBuying(), note: '' };
  } catch (err) {
    console.warn(`⚠️ [AUTO JOBS] silver mail baht table left out: ${err.message}`);
    return { bank: null, note: ` | baht table left out: ${err.message}` };
  }
}

/**
 * The rate for the mail's baht table, read only when the table is switched on (Auto Jobs page, jobs/silverMailOptions.js).
 * Switched off: no rate is read, bank = null (no table) and the run message says " | baht table off", unlike a rate problem.
 * @param {() => boolean} [isOn] the switch (a test passes its own)
 */
async function mailBahtRate(isOn = isBahtTableOn) {
  if (!isOn()) return { bank: null, note: ' | baht table off' };
  return readBahtRate();
}

// Inline style pieces of the card (colours from jobs/mailTheme.js)
const FONT = SILVER.FONT;
const MUTED = `color:${SILVER.TEXT_MUTED};`;
const RULE_TOP = `border-top:1px solid ${SILVER.RULE};`;
const INK = SILVER.TEXT;
// The baht table copies the table the reader sent (2026-12-23: "exactly like this"): Calibri bold, a black 1px grid, square corners,
// every row the same size, the numbers centred. The sizes are measured from their picture: 395px wide, a 274px label column, 16pt text.
const BAHT_TABLE_WIDTH = 395;
const BAHT_LABEL_COLUMN = 274;
const BAHT_VALUE_COLUMN = BAHT_TABLE_WIDTH - BAHT_LABEL_COLUMN;

// The baht table above the card. The grid holds the three rows only: the rate source is a small line under it (see buildEmail).
function bahtTableHtml({ rows }) {
  // border-box: the width counts padding and border, so the browsers keep the 274 / 121 split; Outlook desktop takes the width attributes
  const cell = `box-sizing:border-box;border:1px solid ${SILVER.GRID};padding:5px 7px;font-size:16pt;line-height:26px;font-weight:bold;color:${INK};`;
  const body = rows.map(([label, value]) => [
    '<tr>',
    `<td width="${BAHT_LABEL_COLUMN}" style="width:${BAHT_LABEL_COLUMN}px;${cell}">${label}</td>`,
    `<td width="${BAHT_VALUE_COLUMN}" align="center" style="width:${BAHT_VALUE_COLUMN}px;${cell}text-align:center;">${value}</td>`,
    '</tr>',
  ].join('')).join('\n');
  return [
    `<table role="presentation" width="${BAHT_TABLE_WIDTH}" cellpadding="0" cellspacing="0" border="0" style="width:${BAHT_TABLE_WIDTH}px;max-width:100%;border-collapse:collapse;${SILVER.GRID_FONT}">`,
    body,
    '</table>',
  ].join('\n');
}

/**
 * @param {object} price  { dateThai, timeThai, open, change, changePercent }
 * @param {{ charts?: object[], bank?: { rate: number, bankUpdatedAt?: string } | null }} [options]
 *   charts from buildCharts (none = one-column card without charts); bank = the Bangkok Bank rate from getBblTtBuying (none = no baht table)
 * @returns {{ subject: string, html: string, text: string, attachments: object[] }}
 */
function buildEmail(price, { charts = [], bank = null } = {}) {
  const stamp = formatThaiStamp(price.dateThai, price.timeThai);
  const heading = formatHeading(price.dateThai, price.timeThai);
  const units = unitRows(price.open);
  const change = changeView(price);
  const baht = bahtTable(price, bank);
  const subject = `${SUBJECT_PREFIX} ${stamp.replace(' Thailand Time', ' (TH)')} - ${fixed2(price.open)} USD/Oz`;

  const changeHtml = change
    ? `<tr><td style="padding:10px 0 0 0;font-size:16px;font-weight:bold;white-space:nowrap;color:${change.color};">${change.text}</td></tr>`
    : '';
  // Number is the thing readers look for: bold ink on the right, quiet grey label on the left
  const unitHtml = units.map(([label, value], i) => {
    const top = i === 0 ? 12 : 4;
    const bottom = i === units.length - 1 ? 12 : 4;
    return `<tr><td style="padding:${top}px 0 ${bottom}px 0;${MUTED}">${label}</td><td align="right" style="padding:${top}px 0 ${bottom}px 0;font-weight:bold;color:${INK};">${value}</td></tr>`;
  }).join('\n');
  // Chart blocks: the week chart sits under the unit table (left column), the others in the right column.
  // The card is two columns wide when there are right-column charts, one column otherwise.
  const leftCharts = charts.filter((c) => c.column === 'left');
  const rightCharts = charts.filter((c) => c.column === 'right');
  const wide = rightCharts.length > 0;
  const chartRows = (c, { top, divider }) => {
    const alt = `${c.title}: London Fix ${fixed2(c.first)} to ${fixed2(c.last)}, latest data ${formatDayShort(c.lastDay)}`;
    return [
      `<tr><td style="padding:${top}px 20px 0 20px;${divider ? RULE_TOP : ''}font-size:16px;font-weight:bold;color:${SILVER.ACCENT};">${c.title}</td></tr>`,
      `<tr><td style="padding:10px 20px 14px 20px;"><img src="cid:${c.cid}" width="${c.width}" alt="${alt}" style="display:block;width:100%;max-width:${c.width}px;height:auto;border:0;"></td></tr>`,
    ].join('\n');
  };
  const leftChartHtml = leftCharts.map((c) => chartRows(c, { top: 16, divider: true })).join('\n');
  const chartHtml = rightCharts.map((c, i) => chartRows(c, { top: i === 0 ? 20 : 4, divider: false })).join('\n');
  const attachments = charts.map((c) => ({ filename: c.file, content: c.png, cid: c.cid, contentType: 'image/png', contentDisposition: 'inline' }));

  // Hidden first line: what the inbox list shows next to the subject
  const preheader = `${price.closed ? `${CLOSED_NOTE} ` : ''}${fixed2(price.open)} USD/oz${change ? `, ${change.text}` : ''}${'&nbsp;&zwnj;'.repeat(40)}`;

  const leftWidth = wide ? LEFT_WIDTH : SINGLE_WIDTH;
  const columnsWidth = wide ? LEFT_WIDTH + RIGHT_WIDTH : SINGLE_WIDTH;
  const cardWidth = columnsWidth + 4; // room for the card border so the columns never wrap by a pixel
  const bahtHtml = baht ? bahtTableHtml(baht) : '';
  const leftColumn = [
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;${FONT}color:${INK};">`,
    `<tr><td style="padding:20px 20px 0 20px;font-size:22px;font-weight:bold;">Live Silver Price</td></tr>`,
    `<tr><td style="padding:4px 20px 12px 20px;font-size:14px;color:${INK};">${stamp}</td></tr>`,
    `<tr><td style="padding:0 20px;${RULE_TOP}">`,
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>',
    `<td valign="middle" style="padding:16px 0;"><table role="presentation" cellpadding="0" cellspacing="0" border="0">`,
    `<tr><td style="font-size:14px;${MUTED}">Silver</td></tr>`,
    `<tr><td style="padding:4px 0 0 0;font-size:12px;${MUTED}">USD per ounce</td></tr>`,
    changeHtml,
    '</table></td>',
    `<td valign="middle" align="right" style="padding:16px 0;font-size:64px;line-height:72px;font-weight:bold;white-space:nowrap;color:${INK};">${fixed2(price.open)}</td>`,
    '</tr></table>',
    '</td></tr>',
    `<tr><td style="padding:0 20px 8px 20px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="${RULE_TOP}font-size:14px;">`,
    unitHtml,
    '</table></td></tr>',
    leftChartHtml,
    '</table>',
  ].join('\n');
  const rightColumn = wide
    ? [
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;${FONT}color:${INK};">`,
      chartHtml,
      '<tr><td style="height:20px;font-size:0;line-height:0;">&nbsp;</td></tr>',
      '</table>',
    ].join('\n')
    : '';

  // Two inline-block columns: side by side on a wide screen, stacked on a phone. Outlook desktop (Word engine)
  // ignores inline-block and max-width, so it gets the same columns as a fixed-width table.
  const column = (width, content) => `<div style="display:inline-block;vertical-align:top;width:100%;max-width:${width}px;font-size:14px;line-height:normal;">${content}</div>`;
  const html = [
    `<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;color:${SILVER.PREHEADER};">${preheader}</div>`,
    `<!--[if mso]><table role="presentation" width="${cardWidth}" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->`,
    `<div style="max-width:${cardWidth}px;">`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;${FONT}color:${INK};">`,
    `<tr><td style="padding:0 0 12px 0;font-size:30px;line-height:36px;font-weight:bold;">${heading}</td></tr>`,
    price.closed ? `<tr><td style="padding:0 0 12px 0;font-size:16px;line-height:22px;font-weight:bold;">${CLOSED_NOTE}</td></tr>` : '',
    // The baht table sits right under the headline, above the card, with the rate source in small print under it
    bahtHtml ? `<tr><td style="padding:0 0 6px 0;">${bahtHtml}</td></tr>` : '',
    baht ? `<tr><td style="padding:0 0 12px 0;${SILVER.GRID_FONT}font-size:13px;line-height:18px;${MUTED}">${esc(baht.note)}</td></tr>` : '',
    '</table>',
    // Rounded corners show in most clients; Outlook desktop keeps square corners
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background:${SILVER.PAGE_BG};border:1px solid ${SILVER.CARD_BORDER};border-collapse:separate;border-spacing:0;border-radius:8px;">`,
    '<tr><td style="font-size:0;line-height:0;">',
    `<!--[if mso]><table role="presentation" width="${columnsWidth}" cellpadding="0" cellspacing="0" border="0"><tr><td width="${leftWidth}" valign="top"><![endif]-->`,
    column(leftWidth, leftColumn),
    wide ? `<!--[if mso]></td><td width="${RIGHT_WIDTH}" valign="top"><![endif]-->` : '',
    wide ? column(RIGHT_WIDTH, rightColumn) : '',
    '<!--[if mso]></td></tr></table><![endif]-->',
    '</td></tr>',
    // Footer: one full-width row under both columns, one line
    `<tr><td style="padding:12px 20px 16px 20px;${RULE_TOP}font-size:12px;${MUTED}${FONT}">Source: Kitco &middot; ${FOOTER_TEXT}</td></tr>`,
    '</table>',
    '</div>',
    '<!--[if mso]></td></tr></table><![endif]-->',
  ].filter(Boolean).join('\n');

  const labelWidth = Math.max(...units.map(([label]) => label.length));
  const valueWidth = Math.max(...units.map(([, value]) => value.length));
  const text = [
    heading,
    ...(price.closed ? [CLOSED_NOTE] : []),
    ...(baht ? ['', ...baht.rows.map(([label, value]) => `${label}: ${value}`), baht.note, ''] : []),
    'Live Silver Price',
    stamp,
    '',
    `Silver (USD per ounce): ${fixed2(price.open)}`,
    change ? `Change: ${change.text}` : null,
    '',
    ...units.map(([label, value]) => `${label.padEnd(labelWidth)}  ${value.padStart(valueWidth)}`),
    '',
    ...charts.map((c) => `${c.title} (London Fix, USD per ounce): ${fixed2(c.first)} -> ${fixed2(c.last)}, latest data ${formatDayShort(c.lastDay)}`),
    charts.length ? '' : null,
    `Source: Kitco - ${FOOTER_TEXT}`,
  ].filter((line) => line !== null).join('\n');

  return { subject, html, text, attachments };
}

/**
 * How a scheduled round runs (jobs/scheduler.js passes `round` only when jobs.silverRate has "times").
 * The first round (or the only one) reads priceTime (08:00 by default) and saves only when the day has no row yet, as before.
 * A later round (09:00) reads the price of its own hour and adds one more row for the day even when the day has rows (owner, 2026-12-23).
 * @param {object} jobConfig
 * @param {{ time: string, index: number }} [round]
 * @returns {{ priceTime: string, later: boolean, since?: string }}
 */
function roundPlan(jobConfig, round) {
  if (!round || !round.index) return { priceTime: readPriceTime(jobConfig), later: false };
  return { priceTime: `${round.time.slice(0, 2)}:00`, later: true, since: round.time };
}

/** The first of the day's rows (readDayRows, time 'HH:MM:SS') saved at or after time 'HH:MM', or null. */
function savedSince(rows, time) {
  return (rows || []).find((row) => String(row.time).slice(0, 5) >= time) || null;
}

/**
 * The price for a later round (09:00) on a day the market is closed (a holiday, e.g. 25 Dec): the round's hour has no price and
 * Kitco's last hourly bars do not move at all. Then the round sends the price the market stopped at, and the mail says so.
 * null = the market does not look closed (a late or broken Kitco answer), so the normal error stands and the round retries.
 */
async function closedMarketPrice(dateThai, timeThai) {
  try {
    const roundMs = Date.parse(`${dateThai}T${timeThai}:00+07:00`);
    const recent = (await fetchHourlyBars(addDays(dateThai, -7), dateThai))
      .filter((b) => b && Date.parse(b.stamp) <= roundMs)
      .sort((a, b) => Date.parse(b.stamp) - Date.parse(a.stamp))
      .slice(0, CLOSED_FLAT_BARS);
    if (recent.length < CLOSED_FLAT_BARS || Date.parse(recent[0].stamp) === roundMs) return null;
    const last = recent[0].close;
    if (!recent.every((b) => b.open === last && b.high === last && b.low === last && b.close === last)) return null;
    const price = await getSilverLatest(new Date(Date.parse(recent[0].stamp)));
    return { ...price, dateThai, timeThai, closed: true };
  } catch {
    return null; // the error of the normal read is the one to report
  }
}

/**
 * @param {{ jobConfig: object, allowedDomains: string[], dateThai: string, report?: (stepKey: string, state: 'active'|'done'|'failed') => void,
 *           test?: boolean, dryRun?: boolean, overrides?: { to?: any, cc?: any, bcc?: any },
 *   test: the same mail, only to overrides.to (the test address), no database save.
 *           mode?: 'schedule'|'mail'|'save'|'both', round?: { time: string, index: number } }} ctx
 *   round: the scheduled round (several times a day), see roundPlan.
 *   mode: 'schedule' (default) = the priceTime price (08:00 by default; a later round: its own hour), save (if enabled) + mail. The other modes are the manual buttons on the Auto Jobs
 *   page: they use the Kitco price of the CURRENT hour and the current Thai time; 'mail' sends only, 'save' saves only
 *   (it needs dbWrite.enabled), 'both' does both. A manual save ignores a row that the day already has (adds one more row, like staff re-keying when the rate moves);
 *   the 08:00 run still skips when the day already has a row; a later round (09:00) adds one more row.
 * @returns {Promise<{ status: 'ok'|'skipped'|'dry-run', message: string, price?: object, email?: object,
 *           recipientLists: { to: string[], cc: string[], bcc: string[] }, recipientResults?: object[], data?: object }>}
 *   Throws when the run failed and may be retried.
 */
async function run({ jobConfig, allowedDomains, dateThai, report = () => {}, test = false, dryRun = false, overrides = {}, mode = 'schedule', round }) {
  const manual = mode !== 'schedule';
  const wantSave = mode !== 'mail';
  const wantMail = mode !== 'save';
  const saveOnly = !wantMail && wantSave;
  const plan = roundPlan(jobConfig, round); // a scheduled round: which hour's price, and does it add a row for the day
  const force = manual || plan.later; // the manual buttons and a later round (09:00) may add another row for the day
  // Only a run that sends mail needs recipients; the "Save to database" button does not
  const recipientLists = wantMail ? recipientsFor({ jobConfig, overrides, test, allowedDomains }) : noRecipients();

  if (isWeekend(dateThai)) {
    return { status: 'skipped', message: `Weekend (${dateThai}), Kitco market closed`, recipientLists };
  }

  report('price', 'active');
  let price;
  try {
    price = manual ? await getSilverLatest() : await getSilverAtThai(dateThai, plan.priceTime); // a throw here leaves "price" as the failed step
  } catch (err) {
    // A later round on a market holiday sends the price the market stopped at; anything else keeps failing and retries
    price = !manual && plan.later ? await closedMarketPrice(dateThai, plan.priceTime) : null;
    if (!price) throw err;
  }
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
        // A later round adds one row only: a row saved at or after its time today (its own save before a mail retry, or a press) is enough
        const earlier = !manual && plan.later ? savedSince(await readDayRows(dateThai), plan.since) : null;
        const saved = earlier
          ? { status: 'exists', message: `skipped: a row was already saved at ${earlier.time} today` }
          : await recordSilverRate({ dateThai, londonFix: price.open, jobConfig, force });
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
    return { status: saveResult && saveResult.status === 'saved' ? 'ok' : 'skipped', message: `Silver ${fixed2(price.open)} USD/Oz${saveNote}`, price, save: saveResult, recipientLists };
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
  // The baht table needs the bank rate: a problem only leaves the table out, never the mail; the page switch can turn the table off
  const { bank, note: bahtNote } = await mailBahtRate();
  const email = buildEmail(price, { charts, bank });

  if (dryRun) {
    return { status: 'dry-run', message: `Price ${fixed2(price.open)} USD/Oz (not sent)${chartNote}${bahtNote}`, price, email, recipientLists };
  }

  // Throws when nothing was accepted (safe to retry); once any address accepted, the mail is out and is never sent again
  const sent = await sendJobMail({ lists: recipientLists, email, fromName: jobConfig.fromName, report });
  const { recipientResults, warning } = sent;
  return {
    status: 'ok',
    message: `Silver ${fixed2(price.open)} USD/Oz sent to ${sent.acceptedCount} address(es)${warning}${price.closed ? ' | market closed: latest price sent' : ''}${saveNote}${chartNote}${bahtNote}`,
    price,
    recipientLists,
    recipientResults,
    save: saveResult,
    data: { price: price.open },
  };
}

/**
 * Does this manual run (a Run now button) end today's round? Asked by the scheduler after the run (jobs/scheduler.js, runManual).
 * Yes only when the press really did its work: mail / both = the mail server accepted the mail, save = the row was really written.
 * A skipped or failed press never ends the round. A press whose price is not from today does not stand in for today's round either
 * (getSilverLatest already throws on an old bar; this keeps the rule explicit).
 * @param {{ action: 'mail'|'save'|'both', result: object, dateThai: string }} ctx dateThai = today in Thailand (the scheduler's clock)
 * @returns {boolean}
 */
function manualRunEndsRound({ action, result, dateThai }) {
  if (!result || result.status !== 'ok' || !result.price || result.price.dateThai !== dateThai) return false;
  if (action === 'save') return Boolean(result.save && result.save.status === 'saved');
  return Array.isArray(result.recipientResults) && result.recipientResults.some((r) => r.result === 'accepted');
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
 * The mail as it would be sent right now (latest Kitco price, charts from the database, the baht table when it is switched on), for the Preview button on the Auto Jobs page.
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
  const { bank } = await mailBahtRate();
  const email = buildEmail(price, { charts, bank });
  let body = email.html;
  for (const file of email.attachments) {
    body = body.split(`cid:${file.cid}`).join(`data:image/png;base64,${Buffer.from(file.content).toString('base64')}`);
  }
  return { subject: email.subject, html: previewPage(email.subject, body), nowThai: price.timeThai, chartCount: charts.length };
}

module.exports = { id, label, steps, run, roundPlan, savedSince, closedMarketPrice, manualRunEndsRound, buildEmail, bahtPerKilo, bahtTable, readBahtRate, mailBahtRate, peek, preview, SUBJECT_PREFIX };
