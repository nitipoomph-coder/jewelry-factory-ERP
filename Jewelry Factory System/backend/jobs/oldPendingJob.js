/**
 * Job: Old Pending Orders mail, every Friday at the time in config/autoJobs.json -> jobs.oldPending.time (08:00 Thai).
 *
 * Replaces the legacy mail "SSA_PO_04_Old pending orders BBC/BBQ (<Sales>)": no greeting and no other words above the tables (asked 2026-12-23 / 2026-12-24;
 * a group may still set its own "greeting"), then a summary (the owner's sketch, 2026-12-23, drawn again 2026-12-24): one table per
 * sales name ("Team: <OrdHD.SalesName>") with the Total row right under the headings, then one row per customer code, largest amount first.
 * Columns: customer code, Orders, Qty, Amount (USD). The heading over the codes says how old the orders are ("> 6 Months"), not "Cust".
 * Every mail carries the order list itself as Excel files, one per sales name (asked 2026-12-23: each reader opens the file of their own team;
 * teamFiles, buildExcel, library exceljs: Order, Cust, Sales, PO, Date, Due, Plan, Export, Qty, Balance, Status, oldest order first), so the
 * reader sees which orders and can sort and filter. Under each team table the mail names its file. Built in memory, never saved on the disk.
 * One mail per group: jobs.oldPending.groups[] = { name, sales: [exact OrdHD.SalesName values] or "*", to, cc, bcc }. "*" = every sales name
 * no other group lists, so one group with "*" gives one mail with every team. A group with no old pending order that Friday gets no mail.
 * No address is written in the code; the owner types them into the config.
 * Orders: prefixes (default BBC, BBQ), not closed (CloseStatus = 'N'), order date at least minMonths (6) and at most maxMonths (default null = no limit)
 * before the send date, counted back from it. Details and the column sources: services/oldPendingService.js, docs/modules/auto-jobs-old-pending.md.
 * Data boundary: database SELECT on OrdHD and OrdDT only + email. This job never writes to the database. The only thing it writes is the small
 * file data/old-pending-sent.json (which groups were already mailed today), after a real scheduled mail was accepted.
 * Why that file: one run sends several mails but the scheduler retries a whole run. If group 2 fails after group 1 was accepted, the retry sends
 * only the groups that are still missing, so nobody gets the same mail twice.
 * Rules: the scheduled run sends on Fridays only (runDays: [5]). A manual send (mode 'mail') works on any day and ignores the file.
 * A test mail is the same mail as the real one and goes only to the test address ("testTo" in the config or --to=), never to the
 * real recipients of the groups (jobConfig.recipientsFor).
 * Auto Jobs page: peek() feeds the Run now panel (who has old pending orders now, which mail carries them and to whom; one SELECT, no Excel
 * file) and preview() shows the mail of the first group that has orders. Both only read: nothing is sent or written.
 * Customers appear by code only (never the name). Colours and fonts: jobs/mailTheme.js (REPORT).
 */
const path = require('path');
const mailService = require('../services/mailService'); // looked up at send time, so a test script can replace sendMail
const { readOldPendingOrders, assignToGroups, ageWindow, PREFIX_PATTERN, ALL_SALES } = require('../services/oldPendingService');
const { loadConfig, recipientsFor, noRecipients } = require('./jobConfig');
const { formatDayLong, thaiNow } = require('./thaiTime');
const { FRIDAY, isFriday } = require('./runDays');
const { money, whole, esc } = require('./mailFormat');
const { REPORT, FOOTER_TEXT, reportMail, previewPage } = require('./mailTheme');
const { recipientResultsOf } = require('./sendJobMail');
const { readJson, writeJsonAtomic } = require('./jsonFile');

const id = 'oldPending';
const label = 'Old Pending Orders Mail';
// Steps shown on the Auto Jobs page after the automatic "Scheduled time" step
const steps = [
  { key: 'read', label: 'Read orders' },
  { key: 'send', label: 'Send mail' },
  { key: 'accepted', label: 'Mail server accepted' },
];

// Start of the subject, as the legacy mail (never "FW:"). The mail adds "BBC/BBQ (<group>) <date>" after it.
const SUBJECT_PREFIX = 'SSA_PO_04_Old pending orders';
const SENT_PATH = path.join(__dirname, '..', 'data', 'old-pending-sent.json');

// Older than 6 months, no upper limit (the owner, 2026-12-23)
const DEFAULTS = { prefixes: ['BBC', 'BBQ'], minMonths: 6, maxMonths: null };

// "2026-12-25" -> "25 December 2026" (Gregorian year)
const formatDay = formatDayLong;

// "2026-12-25" -> "25/12/26" (the legacy form, the Excel dates) and "25/12/2026" (the reply-by date in the sentence); null -> ""
function shortDay(day) {
  if (!day) return '';
  const [y, m, d] = day.split('-');
  return `${d}/${m}/${y.slice(2)}`;
}

// Status colours of the legacy form (green from 85 %, orange from 50 %, otherwise red), used in the Excel file
const statusColor = (percent) => (percent > 84.99 ? REPORT.STATUS_GOOD : percent > 49.99 ? REPORT.STATUS_WARN : REPORT.STATUS_BAD);

// Columns of the order list in the Excel file: heading and alignment, in this order
const COLS = [
  { head: 'Order', align: 'left' },
  { head: 'Cust', align: 'left' },
  { head: 'Sales', align: 'left' },
  { head: 'PO', align: 'left' },
  { head: 'Date', align: 'center' },
  { head: 'Due', align: 'center' },
  { head: 'Plan', align: 'center' },
  { head: 'Export', align: 'center' },
  { head: 'Qty', align: 'right' },
  { head: 'Balance', align: 'right' },
  { head: 'Status', align: 'center' },
];

// Columns of the summary table in the mail (fixed widths). Counts centred and money right, as in the Approve Date table. The first column
// holds the customer codes and has no fixed heading: ageHeading gives it (the owner's sketch).
const SUMMARY_COLS = [
  { align: 'left', width: 110 },
  { head: 'Orders', align: 'center', width: 90 },
  { head: 'Qty', align: 'center', width: 110 },
  { head: 'Amount (USD)', align: 'right', width: 170 },
];
const SUMMARY_WIDTH = SUMMARY_COLS.reduce((sum, c) => sum + c.width, 0);
// How old the orders are: "> 6 Months" without an upper limit, "3-5 Months" with one
const ageHeading = (minMonths, maxMonths) => (maxMonths === null ? `> ${minMonths} Months` : `${minMonths}-${maxMonths} Months`);
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The orders of one mail per sales name ("Team"), then per customer code: how many orders, their qty and amount (USD, to the cent).
 * Teams by name; customers by amount, largest first, the same amount by code (the mail never changes order between two reads).
 * @returns {{ sales: string, rows: { customer: string, orders: number, qty: number, amount: number }[], total: { orders: number, qty: number, amount: number } }[]}
 */
function summarize(orders) {
  const teams = new Map();
  for (const o of orders) {
    const team = o.sales || '(blank)';
    const customer = o.customer || '(blank)';
    if (!teams.has(team)) teams.set(team, new Map());
    const rows = teams.get(team);
    const row = rows.get(customer) || { customer, orders: 0, qty: 0, amount: 0 };
    row.orders += 1;
    row.qty += o.qty;
    row.amount += o.amount || 0;
    rows.set(customer, row);
  }
  return [...teams.keys()].sort(byText).map((sales) => {
    const rows = [...teams.get(sales).values()]
      .map((r) => ({ ...r, qty: cents(r.qty), amount: cents(r.amount) }))
      .sort((a, b) => b.amount - a.amount || byText(a.customer, b.customer));
    const sum = (key) => rows.reduce((s, r) => s + r[key], 0);
    return { sales, rows, total: { orders: sum('orders'), qty: cents(sum('qty')), amount: cents(sum('amount')) } };
  });
}

// "SSA_PO_04_Old pending orders BBC/BBQ (SalesA) 25 December 2026": the subject of a group's mail (the Excel file is named after it)
function subjectOf(dateThai, groupName, prefixes) {
  return `${SUBJECT_PREFIX} ${prefixes.join('/')} (${groupName}) ${formatDay(dateThai)}`;
}

// The Excel file name of one sales name: "Old_pending_Sales_B.-Helper_25_Dec_2026.xlsx" (chosen 2026-12-23: the team first so a reader finds
// their file in the attachment list, the date so the files of two weeks do not overwrite each other, "_" instead of spaces)
function teamFileName(dateThai, sales) {
  const [day, month, year] = formatDay(dateThai).split(' ');
  return attachmentNameOf(['Old pending', sales, day, month.slice(0, 3), year].join(' ').replace(/\s+/g, '_'));
}

// One Excel file per sales name of a mail (teamFileName), sorted by name like the team tables. A blank sales name is "(blank)", as in the
// tables. The orders keep their order (oldest first).
function teamFiles(dateThai, prefixes, orders) {
  const bySales = new Map();
  for (const o of orders) {
    const sales = o.sales || '(blank)';
    if (!bySales.has(sales)) bySales.set(sales, []);
    bySales.get(sales).push(o);
  }
  return [...bySales.keys()].sort(byText).map((sales) => ({ sales, filename: teamFileName(dateThai, sales), orders: bySales.get(sales) }));
}

/**
 * @param {{ dateThai: string, group: { name: string, greeting?: string }, orders: object[], prefixes: string[], minMonths?: number, maxMonths?: number|null }} data
 * @returns {{ subject: string, html: string, text: string, attachmentNames: string[] }}
 *   Written for Outlook desktop: tables and inline styles only (no flex, grid, class or style block), plus a plain-text version.
 *   orders need sales, customer, qty and amount (summarize); the order list itself goes in the Excel files.
 *   minMonths / maxMonths: the age the orders were read with, for the heading over the customer codes (ageHeading).
 *   attachmentNames: the Excel files that go with the mail, one per sales name (the files themselves come from excelAttachments).
 */
function buildEmail({ dateThai, group, orders, prefixes, minMonths = DEFAULTS.minMonths, maxMonths = DEFAULTS.maxMonths }) {
  const subject = subjectOf(dateThai, group.name, prefixes);
  // No greeting by default (the owner asked 2026-12-24 to remove "Dear All,"); a group's own "greeting" in the config is shown first
  const greeting = group.greeting || '';
  const teams = summarize(orders);
  const files = teamFiles(dateThai, prefixes, orders);
  const fileOf = new Map(files.map((f) => [f.sales, f.filename]));
  const heads = SUMMARY_COLS.map((c) => c.head || ageHeading(minMonths, maxMonths));
  const values = (r) => [esc(r.customer), whole(r.orders), whole(r.qty), money(r.amount)];
  const totals = (t) => ['Total', whole(t.total.orders), whole(t.total.qty), money(t.total.amount)];

  // Sizes and colours are those of the Approve Date mail as it was on 2026-12-24 (copied, not shared): team bar 18px, headings 14px,
  // the Total row 16px bold on the total background and right under the headings, customer rows 13px black, not bold; a line between columns
  const line = (n) => (n ? `border-left:1px solid ${REPORT.BORDER};` : '');
  const align = (n) => SUMMARY_COLS[n].align;
  const band = (text) => `<tr><td colspan="${SUMMARY_COLS.length}" bgcolor="${REPORT.HEADING}" style="padding:10px 12px;background:${REPORT.HEADING};font-size:18px;font-weight:bold;line-height:1.3;color:${REPORT.HEADING_TEXT};">${esc(text)}</td></tr>`;
  const headTd = (text, n) => `<td align="${align(n)}" style="padding:4px 10px;background:${REPORT.HEADER_ROW_BG};border-bottom:1px solid ${REPORT.BORDER};${line(n)}font-size:14px;line-height:15px;font-weight:bold;color:${REPORT.TEXT};text-align:${align(n)};white-space:nowrap;">${esc(text)}</td>`;
  const cell = (n, content, total) => {
    const box = total
      ? `padding:6px 10px;line-height:15px;font-size:16px;font-weight:bold;border-bottom:2px solid ${REPORT.BORDER};background:${REPORT.TOTAL_ROW_BG};color:${n ? REPORT.NUMBER : REPORT.HEADING};`
      : `padding:1px 10px;line-height:14px;font-size:13px;font-weight:normal;border-bottom:1px solid ${REPORT.ROW_RULE};color:${REPORT.ROW_TEXT};`;
    return `<td align="${align(n)}" style="${box}${line(n)}text-align:${align(n)};white-space:nowrap;">${content}</td>`;
  };
  const teamTable = (t) => [
    `<table role="presentation" width="${SUMMARY_WIDTH}" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;table-layout:fixed;width:${SUMMARY_WIDTH}px;border:1px solid ${REPORT.BORDER};${REPORT.FONT}">`,
    `<colgroup>${SUMMARY_COLS.map((c) => `<col width="${c.width}" />`).join('')}</colgroup>`,
    band(`Team: ${t.sales}`),
    // The Excel file of this team, so the reader knows which attachment to open
    `<tr><td colspan="${SUMMARY_COLS.length}" style="padding:4px 10px;border-bottom:1px solid ${REPORT.BORDER};font-size:13px;color:${REPORT.TEXT};">Excel file: ${esc(fileOf.get(t.sales))}</td></tr>`,
    `<tr>${heads.map(headTd).join('')}</tr>`,
    `<tr>${totals(t).map((v, n) => cell(n, v, true)).join('')}</tr>`,
    ...t.rows.map((r) => `<tr>${values(r).map((v, n) => cell(n, v)).join('')}</tr>`),
    '</table>',
  ].join('');
  // A gap between two teams: an empty paragraph of a fixed height (Outlook ignores a margin on a table)
  const gap = '<p style="margin:0;height:16px;line-height:16px;font-size:1px;">&nbsp;</p>';

  const html = reportMail([
    greeting ? `<p style="margin:0 0 14px 0;font-size:15px;color:${REPORT.TEXT};">${esc(greeting)}</p>` : '',
    teams.map(teamTable).join(gap),
  ]);

  const text = [
    ...(greeting ? [greeting, ''] : []),
    ...teams.flatMap((t) => [
      `Team: ${t.sales}`,
      `Excel file: ${fileOf.get(t.sales)}`,
      heads.join(' | '),
      totals(t).join(' | '),
      ...t.rows.map((r) => [r.customer, whole(r.orders), whole(r.qty), money(r.amount)].join(' | ')),
      '',
    ]),
    FOOTER_TEXT,
  ].join('\n');

  return { subject, html, text, attachmentNames: files.map((f) => f.filename) };
}

// ---- the Excel file attached to every mail: the orders behind the summary, one row each, ready to sort and filter ----

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const SHEET_NAME = 'Old pending orders';
const DATE_FORMAT = 'dd/mm/yy'; // as the legacy form
const NUMBER_FORMAT = '#,##0';
const PERCENT_FORMAT = '0%';
const BASE_FONT = { name: 'Calibri', size: 11 }; // the font of the mail

// Sheet column (1 based) of a heading in COLS
const colOf = (head) => COLS.findIndex((c) => c.head === head) + 1;
const QTY_COL = colOf('Qty');
const BALANCE_COL = colOf('Balance');
const STATUS_COL = colOf('Status');
const DATE_COLS = ['Date', 'Due', 'Plan', 'Export'].map(colOf);

// Excel wants a colour as ARGB: a '#rrggbb' colour of mailTheme.js gets "FF" (fully opaque) in front. No colour is written in this file.
const argb = (hex) => `FF${hex.slice(1).toUpperCase()}`;
const fill = (hex) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb: argb(hex) } });
const ink = (hex, bold = false) => ({ ...BASE_FONT, bold, color: { argb: argb(hex) } });
const cents = (n) => Math.round(n * 100) / 100;
// A percent as the fraction the "0%" format wants, to two decimals of a percent (91.3 -> 0.913; a plain division gives 0.9129999999999999)
const fraction = (percent) => Math.round(percent * 100) / 10000;

// "2026-12-25" -> that day at 00:00 UTC, which Excel stores as a whole day (no time zone shift); nothing -> null (an empty cell)
function excelDay(day) {
  if (!day) return null;
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

// The file is named like the subject; the characters a Windows file name cannot hold (the "/" of BBC/BBQ) become "-"
function attachmentNameOf(subject) {
  return `${subject.replace(/[\\/:*?"<>|]/g, '-')}.xlsx`;
}

/**
 * The Excel file of one mail: one sheet, a heading row, one row per order (oldest order date first) and a Total row.
 * Dates are real dates and Qty, Balance and Status are real numbers, so the reader can sort, filter and sum. The Total row uses SUBTOTAL, so it
 * follows the filter. Built in memory only. Customers by code only, like the mail.
 * @param {object[]} orders  the orders of one group (at least one), from services/oldPendingService.js
 * @returns {Promise<Buffer>}
 */
async function buildExcel(orders) {
  if (!orders.length) throw new Error('The Excel file needs at least one order');
  const ExcelJS = require('exceljs'); // loaded on first use: a job that runs once a week must not slow the start of the backend
  const wb = new ExcelJS.Workbook();
  wb.creator = 'CLL Auto Jobs';
  wb.calcProperties.fullCalcOnLoad = true; // Excel works out the Total row itself when the file is opened; the saved numbers are for previews
  const ws = wb.addWorksheet(SHEET_NAME, {
    views: [{ state: 'frozen', ySplit: 1 }],
    pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: '1:1' },
  });
  const lastRow = orders.length + 1; // row 1 holds the headings
  const totalRow = lastRow + 1;
  const letter = (col) => ws.getColumn(col).letter;
  const subtotal = (fn, col) => `SUBTOTAL(${fn},${letter(col)}2:${letter(col)}${lastRow})`;

  ws.addRow(COLS.map((c) => c.head));
  for (const o of orders) {
    ws.addRow([o.orderNo, o.customer, o.sales, o.po, excelDay(o.orderDate), excelDay(o.dueDate), excelDay(o.planDate), excelDay(o.exportDate), o.qty, o.balance, fraction(o.percent)]);
  }
  const total = ws.addRow([]);
  total.getCell(1).value = { formula: `"Total "&${subtotal(103, 1)}&" order(s)"`, result: `Total ${orders.length} order(s)` };
  total.getCell(QTY_COL).value = { formula: subtotal(109, QTY_COL), result: cents(orders.reduce((s, o) => s + o.qty, 0)) };
  total.getCell(BALANCE_COL).value = { formula: subtotal(109, BALANCE_COL), result: cents(orders.reduce((s, o) => s + o.balance, 0)) };

  // Look: navy heading row, thin lines, the Total row in the light heading colour, the Status cell in the colours of the legacy form
  const edge = { style: 'thin', color: { argb: argb(REPORT.BORDER) } };
  for (let r = 1; r <= totalRow; r += 1) {
    for (let c = 1; c <= COLS.length; c += 1) {
      const cell = ws.getCell(r, c);
      cell.border = { top: edge, left: edge, bottom: edge, right: edge };
      cell.alignment = { horizontal: COLS[c - 1].align, vertical: 'middle' };
      if (r === 1) {
        cell.font = ink(REPORT.HEADING_TEXT, true);
        cell.fill = fill(REPORT.HEADING);
      } else if (r === totalRow) {
        cell.font = ink(REPORT.HEADING, true);
        cell.fill = fill(REPORT.HEADER_ROW_BG);
      } else {
        cell.font = ink(REPORT.TEXT);
      }
    }
  }
  ws.getRow(1).height = 22;
  orders.forEach((o, i) => {
    const r = i + 2;
    for (const c of DATE_COLS) ws.getCell(r, c).numFmt = DATE_FORMAT;
    ws.getCell(r, QTY_COL).numFmt = NUMBER_FORMAT;
    const balance = ws.getCell(r, BALANCE_COL);
    balance.numFmt = NUMBER_FORMAT;
    if (o.balance < 0) balance.font = ink(REPORT.ALERT);
    const status = ws.getCell(r, STATUS_COL);
    status.numFmt = PERCENT_FORMAT;
    status.fill = fill(statusColor(o.percent));
    status.font = ink(REPORT.STATUS_TEXT, true);
  });
  ws.getCell(totalRow, QTY_COL).numFmt = NUMBER_FORMAT;
  ws.getCell(totalRow, BALANCE_COL).numFmt = NUMBER_FORMAT;

  // Widths in characters, same order as COLS: the text columns follow their longest value (8 to 40; the "Total ..." label needs 18 in the first one)
  const fit = (col, key) => Math.min(40, Math.max(8, Math.max(COLS[col - 1].head.length, ...orders.map((o) => String(o[key] || '').length)) + 3));
  [Math.max(18, fit(1, 'orderNo')), fit(2, 'customer'), fit(3, 'sales'), fit(4, 'po'), 11, 11, 11, 11, 11, 11, 10]
    .forEach((width, i) => { ws.getColumn(i + 1).width = width; });
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: lastRow, column: COLS.length } }; // the Total row stays outside the filter

  return Buffer.from(await wb.xlsx.writeBuffer());
}

// The files of one mail as sendMail takes them: one per sales name (teamFiles)
async function excelAttachments(dateThai, prefixes, orders) {
  const files = [];
  for (const f of teamFiles(dateThai, prefixes, orders)) files.push({ filename: f.filename, content: await buildExcel(f.orders), contentType: XLSX_TYPE });
  return files;
}

const asInt = (value, name, min, max) => {
  if (!Number.isInteger(value) || value < min || (max !== undefined && value > max)) {
    throw new Error(`jobs.oldPending.${name} must be a whole number${max === undefined ? ` from ${min}` : ` from ${min} to ${max}`}, got ${JSON.stringify(value)}`);
  }
  return value;
};

/**
 * Checks and fills in the jobs.oldPending block. Throws a clear message on a mistake (a typo must not silently drop a sales person).
 * @returns {{ prefixes: string[], minMonths: number, maxMonths: number|null, groups: { name: string, sales: string[], to: any, cc: any, bcc: any, greeting?: string }[] }}
 */
function readSettings(jobConfig) {
  const cfg = jobConfig || {};
  const prefixes = (cfg.prefixes === undefined ? DEFAULTS.prefixes : cfg.prefixes);
  if (!Array.isArray(prefixes) || !prefixes.length || !prefixes.every((p) => PREFIX_PATTERN.test(String(p)))) {
    throw new Error('jobs.oldPending.prefixes must be a non-empty list such as ["BBC", "BBQ"]');
  }
  const minMonths = asInt(cfg.minMonths === undefined ? DEFAULTS.minMonths : cfg.minMonths, 'minMonths', 1, 120);
  const rawMax = cfg.maxMonths === undefined ? DEFAULTS.maxMonths : cfg.maxMonths;
  const maxMonths = rawMax === null ? null : asInt(rawMax, 'maxMonths', minMonths, 240);

  if (!Array.isArray(cfg.groups) || !cfg.groups.length) throw new Error('jobs.oldPending.groups must list at least one sales person');
  const names = new Set();
  const owners = new Map();
  let everyoneGroup = null;
  const groups = cfg.groups.map((g, i) => {
    const sales = (Array.isArray(g && g.sales) ? g.sales : g && g.sales ? [g.sales] : []).map((s) => String(s).trim()).filter(Boolean);
    if (!sales.length) throw new Error(`jobs.oldPending.groups[${i}] needs "sales" (the OrdHD.SalesName values of this person, or "*" for every sales name)`);
    const everyone = sales.includes(ALL_SALES);
    if (everyone && sales.length > 1) throw new Error(`jobs.oldPending.groups[${i}]: "*" (every sales name) must be alone in "sales"`);
    const name = String((g && g.name) || (everyone ? 'All' : sales[0])).trim();
    if (names.has(name.toLowerCase())) throw new Error(`jobs.oldPending.groups: the name "${name}" is used twice`);
    names.add(name.toLowerCase());
    if (everyone) {
      if (everyoneGroup) throw new Error(`jobs.oldPending.groups: only one group can have "sales": "*" ("${everyoneGroup}" and "${name}")`);
      everyoneGroup = name;
    }
    for (const s of everyone ? [] : sales) {
      const key = s.toLowerCase();
      if (owners.has(key)) throw new Error(`jobs.oldPending.groups: the sales name "${s}" is in both "${owners.get(key)}" and "${name}"`);
      owners.set(key, name);
    }
    return { name, sales, to: g.to, cc: g.cc, bcc: g.bcc, ...(g.greeting ? { greeting: String(g.greeting) } : {}) };
  });
  return { prefixes: prefixes.map((p) => String(p).toUpperCase()), minMonths, maxMonths, groups };
}

// ---- the file that remembers which groups were already mailed today ----

// The groups already mailed on this date. No file or a broken file: nothing was sent yet.
function sentOn(dateThai, sentPath) {
  const parsed = readJson(sentPath);
  return parsed && parsed.date === dateThai && parsed.sent && typeof parsed.sent === 'object' ? parsed.sent : {};
}

function readSent(dateThai, sentPath = SENT_PATH) {
  return new Set(Object.keys(sentOn(dateThai, sentPath)));
}

/** Adds one group to today's list (temporary file, then rename). A new day starts a new list. Never throws: the mail is already out. */
function markSent(dateThai, name, sentPath = SENT_PATH) {
  try {
    const sent = sentOn(dateThai, sentPath);
    sent[name] = new Date().toISOString();
    writeJsonAtomic(sentPath, { date: dateThai, sent });
  } catch (err) {
    console.error(`❌ [AUTO JOBS] old pending sent file not saved, a retry may repeat the mail of ${name}: ${err.message}`);
  }
}

/**
 * @param {{ jobConfig: object, allowedDomains: string[], dateThai: string, report?: Function, test?: boolean, dryRun?: boolean,
 *           overrides?: { to?: any, cc?: any, bcc?: any }, mode?: 'schedule'|'mail'|'save'|'both', groupName?: string, sentPath?: string }} ctx
 *   Scheduled run = mode 'schedule' (the default) without test or dryRun: only that run skips a day that is not a Friday, and only that run
 *   reads and writes the sent file. groupName limits the run to one group (test script).
 *   test: the same mails, only to overrides.to (the test address), never to the groups' recipients; refused without one.
 * @returns {Promise<{ status: 'ok'|'skipped'|'dry-run', message: string, email?: object, emails?: object[], recipientLists: object, recipientResults?: object[], data?: object }>}
 *   Throws when a mail failed and the run may be retried (the groups already mailed are not mailed again).
 */
async function run({ jobConfig, allowedDomains, dateThai, report = () => {}, test = false, dryRun = false, overrides = {}, mode = 'schedule', groupName, sentPath }) {
  if (mode === 'save') return { status: 'skipped', message: 'This job has no database save', recipientLists: noRecipients() };
  const real = mode === 'schedule' && !test && !dryRun;
  // Not a Friday: nothing to do, and a config typo must not make the run retry on the other six days
  if (real && !isFriday(dateThai)) return { status: 'skipped', message: `Not a Friday (${dateThai}), no mail`, recipientLists: noRecipients() };

  const settings = readSettings(jobConfig);
  const testLists = test ? recipientsFor({ overrides, test, allowedDomains }) : null; // throws without a test address
  let groups = settings.groups;
  if (groupName) {
    groups = groups.filter((g) => g.name.toLowerCase() === String(groupName).toLowerCase());
    if (!groups.length) throw new Error(`No group named "${groupName}" in jobs.oldPending.groups`);
  }

  // Recipients of every group are checked before anything is read or sent. A dry run only reports the problem.
  const warnings = [];
  const listsOf = new Map();
  for (const g of groups) {
    try {
      listsOf.set(g.name, testLists || recipientsFor({ jobConfig: g, overrides, allowedDomains }));
    } catch (err) {
      if (!dryRun) throw new Error(`group "${g.name}": ${err.message}`);
      listsOf.set(g.name, noRecipients());
      warnings.push(`group "${g.name}": ${err.message}`);
    }
  }
  const allLists = { to: [], cc: [], bcc: [] };
  for (const l of listsOf.values()) for (const f of ['to', 'cc', 'bcc']) allLists[f] = [...new Set([...allLists[f], ...l[f]])];

  report('read', 'active');
  const found = await readOldPendingOrders({ dateThai, prefixes: settings.prefixes, minMonths: settings.minMonths, maxMonths: settings.maxMonths }); // a throw leaves "read" as the failed step
  const { byGroup, unmatched } = assignToGroups(found.orders, groups);
  report('read', 'done');

  const sentToday = real ? readSent(dateThai, sentPath) : new Set();
  const entries = groups.map((g) => {
    const orders = byGroup.get(g.name);
    const email = orders.length ? buildEmail({ dateThai, group: g, orders, prefixes: settings.prefixes, minMonths: settings.minMonths, maxMonths: settings.maxMonths }) : null;
    return { group: g, orders, email, lists: listsOf.get(g.name), alreadySent: sentToday.has(g.name) };
  });
  const data = {
    window: { from: found.from, to: found.to },
    groups: entries.map((e) => ({ name: e.group.name, orders: e.orders.length, mail: !e.orders.length ? 'none' : e.alreadySent ? 'already sent' : 'to send' })),
    unmatched,
    ...(warnings.length ? { warnings } : {}),
  };
  const withOrders = entries.filter((e) => e.orders.length);
  const notes = [
    ...(unmatched.length ? [`sales names with no group: ${unmatched.map((u) => `${u.sales} (${u.orders})`).join(', ')}`] : []),
    ...warnings,
  ];
  const noteText = notes.length ? ` | ${notes.join(' | ')}` : '';

  if (dryRun) {
    const emails = [];
    for (const e of withOrders) {
      // The Excel file is built here too, so a dry run proves it works (a script can save it to look at)
      emails.push({ group: e.group.name, orders: e.orders.length, ...e.email, attachments: await excelAttachments(dateThai, settings.prefixes, e.orders), recipientLists: e.lists });
    }
    return {
      status: 'dry-run',
      message: `${withOrders.length} mail(s), ${found.orders.length} order(s) (not sent)${noteText}`,
      email: emails[0],
      emails,
      recipientLists: allLists,
      data,
    };
  }

  const todo = withOrders.filter((e) => !e.alreadySent);
  if (!todo.length) {
    const why = withOrders.length ? 'every mail of today was already sent' : `no old pending orders for any of the ${groups.length} group(s)`;
    return { status: 'skipped', message: `${why}, no mail${noteText}`, recipientLists: allLists, data };
  }

  report('send', 'active');
  const sent = [];
  const failures = [];
  const recipientResults = [];
  for (const e of todo) {
    let result;
    try {
      // Built inside the try: a mail that says "attached" must never go out without the file (a failure here is retried like a failed send)
      const attachments = await excelAttachments(dateThai, settings.prefixes, e.orders);
      result = await mailService.sendMail({ ...e.lists, subject: e.email.subject, html: e.email.html, text: e.email.text, attachments, fromName: jobConfig.fromName });
    } catch (err) {
      failures.push(`${e.group.name}: ${err.message}`);
      continue;
    }
    // Nothing accepted -> this group failed (safe to retry). Some accepted -> the mail went out, never mail it again.
    if (!result.accepted.length) {
      failures.push(`${e.group.name}: mail server rejected every address (${result.rejected.join(', ')})`);
      continue;
    }
    if (real) markSent(dateThai, e.group.name, sentPath);
    sent.push(e);
    for (const r of recipientResultsOf(e.lists, result)) recipientResults.push({ group: e.group.name, ...r });
  }
  report('send', sent.length ? 'done' : 'failed');
  if (failures.length) {
    report('accepted', 'failed');
    const already = sent.length ? ` (already mailed: ${sent.map((e) => e.group.name).join(', ')})` : '';
    throw new Error(`Old pending mail failed for ${failures.join('; ')}${already}`);
  }
  report('accepted', 'done');

  const rejected = recipientResults.filter((r) => r.result === 'rejected').map((r) => r.address);
  const warning = rejected.length ? ` | rejected: ${rejected.join(', ')}` : '';
  return {
    status: 'ok',
    message: `${sent.length} mail(s): ${sent.map((e) => `${e.group.name} ${e.orders.length}`).join(', ')}${warning}${noteText}`,
    recipientLists: allLists,
    recipientResults,
    data,
  };
}

// ---- Auto Jobs page: the Run now panel and the Preview button (read only: one SELECT, nothing sent or written) ----

const NO_BLOCK = 'Add jobs.oldPending to config/autoJobs.json first (copy the block from config/autoJobs.example.json)';

// The orders a mail sent now would hold. A database problem becomes a short message for the page; the details go to the log.
async function readForPage(dateThai, settings, what) {
  try {
    return await readOldPendingOrders({ dateThai, prefixes: settings.prefixes, minMonths: settings.minMonths, maxMonths: settings.maxMonths });
  } catch (err) {
    console.warn(`⚠️ [AUTO JOBS] old pending ${what}: ${err.message}`);
    throw new Error('Could not read the orders from the database');
  }
}

/**
 * What a mail sent now would hold, for the Run now panel. Read only: one SELECT on OrdHD / OrdDT; no Excel file is built. Never throws.
 * @returns {Promise<{ dateThai: string, nowThai: string, from: string|null, to: string|null, minMonths: number|null, prefixes: string[], orders: number,
 *   sales: { name: string, orders: number, group: string|null, excel: string|null }[],
 *   mails: { group: string, orders: number, subject: string, attachmentNames: string[], to: string[], cc: string[], bcc: string[], error: string|null }[],
 *   groupErrors: { group: string, error: string }[], error: string|null }>}
 *   sales: one row per sales name that has old pending orders now (a name without orders is left out). group null = no group owns the name, so
 *   its orders go in no mail. excel = the name of its Excel file (null without a group). The rows of one group come together (config order),
 *   then the names without a group.
 *   mails: one per group that has orders, with its recipients. groupErrors: every group whose recipients are wrong; a real send refuses to start
 *   until they are fixed (run() checks every group first). error: why there is nothing to show. Customers never appear.
 */
async function peek() {
  const now = thaiNow();
  const result = { dateThai: now.date, nowThai: now.hhmm, from: null, to: null, minMonths: null, prefixes: [], orders: 0, sales: [], mails: [], groupErrors: [], error: null };
  let config;
  let settings;
  try {
    config = loadConfig();
    if (!config.jobs[id]) throw new Error(NO_BLOCK);
    settings = readSettings(config.jobs[id]);
  } catch (err) {
    result.error = err.message;
    return result;
  }
  Object.assign(result, ageWindow(now.date, settings.minMonths, settings.maxMonths), { minMonths: settings.minMonths, prefixes: settings.prefixes });

  const lists = new Map();
  for (const g of settings.groups) {
    try {
      lists.set(g.name, recipientsFor({ jobConfig: g, allowedDomains: config.allowedDomains }));
    } catch (err) {
      result.groupErrors.push({ group: g.name, error: err.message });
    }
  }

  let found;
  try {
    found = await readForPage(now.date, settings, 'peek');
  } catch (err) {
    result.error = err.message;
    return result;
  }
  const { byGroup, unmatched } = assignToGroups(found.orders, settings.groups);
  result.orders = found.orders.length;
  for (const g of settings.groups) {
    const perName = new Map();
    for (const o of byGroup.get(g.name)) perName.set(o.sales, (perName.get(o.sales) || 0) + 1);
    for (const name of [...perName.keys()].sort()) result.sales.push({ name, orders: perName.get(name), group: g.name, excel: teamFileName(now.date, name || '(blank)') });
  }
  for (const u of unmatched) result.sales.push({ name: u.sales, orders: u.orders, group: null, excel: null });
  result.mails = settings.groups.filter((g) => byGroup.get(g.name).length).map((g) => {
    const subject = subjectOf(now.date, g.name, settings.prefixes);
    const groupLists = lists.get(g.name);
    const problem = result.groupErrors.find((e) => e.group === g.name);
    return {
      group: g.name,
      orders: byGroup.get(g.name).length,
      subject,
      attachmentNames: teamFiles(now.date, settings.prefixes, byGroup.get(g.name)).map((f) => f.filename),
      to: groupLists ? groupLists.to : [],
      cc: groupLists ? groupLists.cc : [],
      bcc: groupLists ? groupLists.bcc : [],
      error: problem ? problem.error : null,
    };
  });
  return result;
}

/** The mail of the first group (config order) that has old pending orders now, as it would be sent (Preview button). Read only; no Excel file. */
async function preview() {
  const now = thaiNow();
  const config = loadConfig(); // a missing or broken file throws its own clear message
  if (!config.jobs[id]) throw new Error(NO_BLOCK);
  const settings = readSettings(config.jobs[id]);
  const found = await readForPage(now.date, settings, 'preview');
  const { byGroup } = assignToGroups(found.orders, settings.groups);
  const group = settings.groups.find((g) => byGroup.get(g.name).length);
  if (!group) throw new Error('No group in the config has old pending orders now, so there is no mail to show');
  const orders = byGroup.get(group.name);
  const email = buildEmail({ dateThai: now.date, group, orders, prefixes: settings.prefixes, minMonths: settings.minMonths, maxMonths: settings.maxMonths });
  return { subject: email.subject, html: previewPage(email.subject, email.html), nowThai: now.hhmm, chartCount: 0, orderCount: orders.length };
}

module.exports = { SUBJECT_PREFIX, id, label, steps, runDays: [FRIDAY], run, peek, preview, buildEmail, buildExcel, attachmentNameOf, teamFileName, readSettings, readSent, markSent, isFriday, formatDay, shortDay, ageWindow };
