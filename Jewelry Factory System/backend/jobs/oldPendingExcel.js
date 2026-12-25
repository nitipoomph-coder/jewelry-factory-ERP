/**
 * The Excel files of the Old Pending Orders mail: one file per sales name, with the orders behind the table of that name (library exceljs).
 * Used only when jobs.oldPending.attachExcel is true. Off by default: the owner wants only the mail itself for now (2026-12-25), a download link
 * is planned. The mail is in jobs/oldPendingJob.js.
 *
 * One sheet: Order, Cust, Sales, PO, Date, Due, Plan, Export, Qty, Balance, Status, oldest order date first, then a Total row. The reader opens the
 * file of their own team and can sort and filter it. Built in memory, never saved on the disk. Customers by code only (never the name).
 * Colours: jobs/mailTheme.js (REPORT).
 */
const { REPORT } = require('./mailTheme');
const { formatDayLong } = require('./thaiTime');
const { argb, fill, ink, attachmentNameOf, toAttachment } = require('./excelFormat');

const SHEET_NAME = 'Old pending orders';
const DATE_FORMAT = 'dd/mm/yy'; // as the legacy form
const NUMBER_FORMAT = '#,##0';
const PERCENT_FORMAT = '0%';

// Columns of the sheet: heading and alignment, in this order
const SHEET_COLS = [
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

// Sheet column (1 based) of a heading
const colOf = (head) => SHEET_COLS.findIndex((c) => c.head === head) + 1;
const QTY_COL = colOf('Qty');
const BALANCE_COL = colOf('Balance');
const STATUS_COL = colOf('Status');
const DATE_COLS = ['Date', 'Due', 'Plan', 'Export'].map(colOf);

// Status colours of the legacy form: green from 85 %, orange from 50 %, otherwise red
const statusColor = (percent) => (percent > 84.99 ? REPORT.STATUS_GOOD : percent > 49.99 ? REPORT.STATUS_WARN : REPORT.STATUS_BAD);

const cents = (n) => Math.round(n * 100) / 100;
// A percent as the fraction the "0%" format wants, to two decimals of a percent (91.3 -> 0.913; a plain division gives 0.9129999999999999)
const fraction = (percent) => Math.round(percent * 100) / 10000;

// "2026-12-25" -> that day at 00:00 UTC, which Excel stores as a whole day (no time zone shift); nothing -> null (an empty cell)
function excelDay(day) {
  if (!day) return null;
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

/**
 * The file name of one sales name: "Old_pending_Sales_B.-Helper_25_Dec_2026.xlsx" (chosen 2026-12-23: the team first so a reader finds their file in
 * the attachment list, the date so the files of two weeks do not overwrite each other, "_" instead of spaces).
 */
function teamFileName(dateThai, sales) {
  const [day, month, year] = formatDayLong(dateThai).split(' ');
  return attachmentNameOf(['Old pending', sales, day, month.slice(0, 3), year].join(' ').replace(/\s+/g, '_'));
}

/**
 * The files of one mail, not built yet: one per sales name, sorted by name like the team tables of the mail. A blank sales name is "(blank)", as in
 * those tables. The orders keep their order (oldest first).
 * @returns {{ sales: string, filename: string, orders: object[] }[]}
 */
function teamFiles(dateThai, orders) {
  const bySales = new Map();
  for (const o of orders) {
    const sales = o.sales || '(blank)';
    if (!bySales.has(sales)) bySales.set(sales, []);
    bySales.get(sales).push(o);
  }
  return [...bySales.keys()].sort().map((sales) => ({ sales, filename: teamFileName(dateThai, sales), orders: bySales.get(sales) }));
}

/**
 * One Excel file: a heading row, one row per order (oldest order date first) and a Total row.
 * Dates are real dates and Qty, Balance and Status are real numbers, so the reader can sort, filter and sum. The Total row uses SUBTOTAL, so it
 * follows the filter.
 * @param {object[]} orders  the orders of one sales name (at least one), from services/oldPendingService.js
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

  ws.addRow(SHEET_COLS.map((c) => c.head));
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
    for (let c = 1; c <= SHEET_COLS.length; c += 1) {
      const cell = ws.getCell(r, c);
      cell.border = { top: edge, left: edge, bottom: edge, right: edge };
      cell.alignment = { horizontal: SHEET_COLS[c - 1].align, vertical: 'middle' };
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

  // Widths in characters, same order as SHEET_COLS: the text columns follow their longest value (8 to 40; the "Total ..." label needs 18 in the first one)
  const fit = (col, key) => Math.min(40, Math.max(8, Math.max(SHEET_COLS[col - 1].head.length, ...orders.map((o) => String(o[key] || '').length)) + 3));
  [Math.max(18, fit(1, 'orderNo')), fit(2, 'customer'), fit(3, 'sales'), fit(4, 'po'), 11, 11, 11, 11, 11, 11, 10]
    .forEach((width, i) => { ws.getColumn(i + 1).width = width; });
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: lastRow, column: SHEET_COLS.length } }; // the Total row stays outside the filter

  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** The files of one mail as sendMail takes them (teamFiles, built). Called only when attachExcel is on. */
async function excelAttachments(dateThai, orders) {
  const files = [];
  for (const f of teamFiles(dateThai, orders)) files.push(toAttachment(f.filename, await buildExcel(f.orders)));
  return files;
}

module.exports = { teamFileName, teamFiles, buildExcel, excelAttachments };
