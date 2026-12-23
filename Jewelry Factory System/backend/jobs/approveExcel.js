/**
 * The Excel file of the Approve Date mail (attached to the mail, and downloaded from the Run now panel). Library: exceljs.
 *
 * Two sheets, built from the same orders and the same customer rows as the mail table, so the numbers always agree:
 *   Summary  the mail table: title band, column headings, Total row (SUM of the customer rows) and one row per customer, largest Amount $ first.
 *   Orders   one row per order, largest Amount $ first (EUR orders after them, largest Amount EUR first), with a Note for BBT / BBP orders.
 * The currency sign sits at the left edge of the cell and the number at the right edge (Excel accounting format), like the mail.
 * Customers appear by code only (never the name). Colours come from jobs/mailTheme.js (REPORT).
 */
const { REPORT } = require('./mailTheme');
const { argb, fill, ink } = require('./excelFormat');

const SUMMARY_SHEET = 'Summary';
const ORDERS_SHEET = 'Orders';
const QTY_FORMAT = '#,##0';
const GRAM_FORMAT = '#,##0.00';
const USD_FORMAT = '_("$"* #,##0.00_)'; // the sign at the left edge, the number at the right edge
const EUR_FORMAT = '_("€"* #,##0.00_)';

const cents = (n) => Math.round(n * 100) / 100;
const startsWithAny = (orderNo, prefixes) => (prefixes || []).some((p) => String(orderNo).toUpperCase().startsWith(p));
const edge = { style: 'thin', color: { argb: argb(REPORT.BORDER) } };
const BOX = { top: edge, left: edge, bottom: edge, right: edge };

// Largest Amount $ first; EUR orders after the $ orders, largest Amount EUR first; a tie goes by order number (same idea as the customer rows)
function sortOrders(orders) {
  const isEur = (o) => o.currency === 'EUR';
  const value = (o) => (isEur(o) ? o.amountOrder : o.amountUsd);
  return [...orders].sort((a, b) => (isEur(a) ? 1 : 0) - (isEur(b) ? 1 : 0)
    || Math.round(value(b) * 100) - Math.round(value(a) * 100)
    || (a.orderNo < b.orderNo ? -1 : a.orderNo > b.orderNo ? 1 : 0));
}

function addSummarySheet(wb, { heading, groups }) {
  const ws = wb.addWorksheet(SUMMARY_SHEET, {
    views: [{ showGridLines: false }],
    pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });
  [12, 9, 13, 20, 20, 22].forEach((width, i) => { ws.getColumn(i + 1).width = width; });

  ws.mergeCells('A1:F1');
  const title = ws.getCell('A1');
  title.value = heading;
  title.font = ink(REPORT.HEADING_TEXT, true, 14);
  title.fill = fill(REPORT.HEADING);
  title.alignment = { vertical: 'middle', indent: 1 };
  ws.getRow(1).height = 30;

  ws.addRow(['', 'Order', 'Quantity', 'Amount $', 'Amount €', 'Silver Weight (g)']);
  const first = 4;
  const last = 3 + groups.length;
  // The saved result is for previews that do not calculate; Excel works the formula out itself when the file is opened
  const sum = (col, pick) => ({ formula: `SUM(${col}${first}:${col}${last})`, result: cents(groups.reduce((s, g) => s + pick(g), 0)) });
  ws.addRow([
    'Total',
    sum('B', (g) => g.count),
    sum('C', (g) => (g.qtyN ? g.qty : 0)),
    sum('D', (g) => (g.usdN ? g.usd : 0)),
    sum('E', (g) => (g.eurN ? g.eur : 0)),
    sum('F', (g) => (g.counted ? g.silverG : 0)),
  ]);
  for (const g of groups) {
    ws.addRow([g.code, g.count, g.qtyN ? g.qty : null, g.usdN ? cents(g.usd) : null, g.eurN ? cents(g.eur) : null, g.counted ? cents(g.silverG) : null]);
  }

  for (let r = 2; r <= last; r += 1) {
    const isHeading = r === 2;
    const isTotal = r === 3;
    ws.getRow(r).height = isHeading ? 22 : isTotal ? 28 : 21;
    for (let c = 1; c <= 6; c += 1) {
      const cell = ws.getCell(r, c);
      cell.border = BOX;
      cell.alignment = { vertical: 'middle', horizontal: c === 1 ? 'left' : c <= 3 ? 'center' : 'right', indent: c === 1 ? 1 : 0 };
      if (isHeading) {
        cell.font = ink(REPORT.TEXT, true);
        cell.fill = fill(REPORT.HEADER_ROW_BG);
        continue;
      }
      cell.font = ink(c === 1 ? REPORT.HEADING : REPORT.NUMBER, true, isTotal ? 13 : 11);
      if (isTotal) cell.fill = fill(REPORT.TOTAL_ROW_BG);
      cell.numFmt = c === 4 ? USD_FORMAT : c === 5 ? EUR_FORMAT : c === 6 ? GRAM_FORMAT : QTY_FORMAT;
    }
  }
}

function addOrdersSheet(wb, { orders, prefixes, qtyPrefixes }) {
  const ws = wb.addWorksheet(ORDERS_SHEET, { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.addRow(['Order', 'Customer', 'Currency', 'Quantity', 'Amount $', 'Amount €', 'Silver Weight (g)', 'Note']);
  // Widths leave room for the filter button in each heading
  [16, 13, 12, 14, 20, 20, 22, 30].forEach((width, i) => { ws.getColumn(i + 1).width = width; });
  const note = (o) => (startsWithAny(o.orderNo, prefixes) ? 'Not counted in the totals' : startsWithAny(o.orderNo, qtyPrefixes) ? 'Quantity not counted' : '');
  const sorted = sortOrders(orders);
  for (const o of sorted) {
    const eur = o.currency === 'EUR';
    ws.addRow([o.orderNo, o.customer, o.currency || 'USD', o.qty, eur ? null : cents(o.amountUsd), eur ? cents(o.amountOrder) : null, cents(o.silverG || 0), note(o)]);
  }
  const lastRow = sorted.length + 1;
  for (let r = 1; r <= lastRow; r += 1) {
    for (let c = 1; c <= 8; c += 1) {
      const cell = ws.getCell(r, c);
      cell.border = BOX;
      cell.alignment = { vertical: 'middle', horizontal: c >= 4 && c <= 7 ? 'right' : 'left' };
      if (r === 1) {
        cell.font = ink(REPORT.HEADING_TEXT, true);
        cell.fill = fill(REPORT.HEADING);
        continue;
      }
      cell.font = ink(c <= 2 ? REPORT.HEADING : REPORT.TEXT, c <= 2);
      cell.numFmt = c === 4 ? QTY_FORMAT : c === 5 ? USD_FORMAT : c === 6 ? EUR_FORMAT : c === 7 ? GRAM_FORMAT : 'General';
    }
  }
  ws.getRow(1).height = 22;
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: lastRow, column: 8 } };
}

/**
 * @param {{ heading: string, orders: object[], groups: object[], prefixes?: string[], qtyPrefixes?: string[] }} data
 *   heading: the title of the mail table; orders: the orders of the mail; groups: the customer rows (groupByCustomer in approveDateJob.js);
 *   prefixes / qtyPrefixes: order prefixes left out of the totals / the quantity (only used for the Note column)
 * @returns {Promise<Buffer>}
 */
async function buildExcel({ heading, orders, groups, prefixes = [], qtyPrefixes = [] }) {
  if (!orders.length) throw new Error('The Excel file needs at least one order');
  const ExcelJS = require('exceljs'); // loaded on first use, so the backend starts as fast as before
  const wb = new ExcelJS.Workbook();
  wb.creator = 'CLL Auto Jobs';
  wb.calcProperties.fullCalcOnLoad = true;
  addSummarySheet(wb, { heading, groups });
  addOrdersSheet(wb, { orders, prefixes, qtyPrefixes });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

module.exports = { buildExcel, sortOrders };
