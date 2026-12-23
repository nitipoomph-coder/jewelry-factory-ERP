/**
 * The Excel file of the Approve Date mail (attached to the mail, and downloaded from the Run now panel). Library: exceljs.
 *
 * The file is named "Order_Approve_<yyyy-MM-dd>_<12|18>.xlsx" (the day of the mail and its round: 12 = morning, before 16:00, 18 = evening; the owner wrote
 * yyyy/MM/dd, a slash cannot be in a file name so "-" is used) and holds the BBC orders only (decided 2026-12-23: the readers want the BBC order numbers;
 * the mail table still shows every order). One sheet, "Order", with three columns: Order (the order number), Cust (the customer code, never the name) and QTY
 * (the pieces of that order; Cust and QTY added on the owner's word 2026-12-23), one order per row. Nothing else (the mail table has the money). The rows keep the order of the mail's money: largest Amount $ first, then the EUR
 * orders (largest Amount EUR first), a tie by order number. The heading has a filter button so the list can be searched and sorted in Excel.
 * Colours come from jobs/mailTheme.js (REPORT).
 */
const { REPORT } = require('./mailTheme');
const { argb, fill, ink } = require('./excelFormat');
const { roundName } = require('./approveWindow');

const SHEET = 'Order';
const PREFIX = 'BBC';
const edge = { style: 'thin', color: { argb: argb(REPORT.BORDER) } };
const BOX = { top: edge, left: edge, bottom: edge, right: edge };

/** The file name of a mail: Order_Approve_2026-12-23_12.xlsx. dateThai = 'yyyy-MM-dd', roundTime = 'HH:MM' (the round's time, or the time of a manual run) */
function fileNameFor({ dateThai, roundTime }) {
  return `Order_Approve_${dateThai}_${roundName(roundTime) === 'รอบเช้า' ? '12' : '18'}.xlsx`;
}

/** Only the BBC orders go into the file */
const bbcOrders = (orders) => orders.filter((o) => String(o.orderNo).startsWith(PREFIX));

// Largest Amount $ first; EUR orders after the $ orders, largest Amount EUR first; a tie goes by order number (same idea as the customer rows)
function sortOrders(orders) {
  const isEur = (o) => o.currency === 'EUR';
  const value = (o) => (isEur(o) ? o.amountOrder : o.amountUsd);
  return [...orders].sort((a, b) => (isEur(a) ? 1 : 0) - (isEur(b) ? 1 : 0)
    || Math.round(value(b) * 100) - Math.round(value(a) * 100)
    || (a.orderNo < b.orderNo ? -1 : a.orderNo > b.orderNo ? 1 : 0));
}

/**
 * @param {{ orders: object[] }} data orders: the orders of the mail (each has orderNo; currency and the amounts only decide the row order); the BBC ones are used
 * @returns {Promise<Buffer>}
 */
async function buildExcel({ orders: all }) {
  const orders = bbcOrders(all);
  if (!orders.length) throw new Error('The Excel file needs at least one BBC order');
  const ExcelJS = require('exceljs'); // loaded on first use, so the backend starts as fast as before
  const wb = new ExcelJS.Workbook();
  wb.creator = 'CLL Auto Jobs';
  const ws = wb.addWorksheet(SHEET, { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.getColumn(1).width = 22; // room for the filter button in the heading
  ws.getColumn(2).width = 14;
  ws.getColumn(3).width = 12;
  ws.addRow(['Order', 'Cust', 'QTY']);
  const sorted = sortOrders(orders);
  for (const o of sorted) ws.addRow([o.orderNo, o.customer, Number(o.qty) || 0]);
  for (let r = 1; r <= sorted.length + 1; r += 1) {
    for (let c = 1; c <= 3; c += 1) {
      const cell = ws.getCell(r, c);
      cell.border = BOX;
      cell.alignment = { vertical: 'middle', horizontal: c === 3 ? 'right' : 'left' };
      if (r === 1) {
        cell.font = ink(REPORT.HEADING_TEXT, true);
        cell.fill = fill(REPORT.HEADING);
      } else {
        cell.font = ink(REPORT.HEADING, true);
        if (c === 3) cell.numFmt = '#,##0';
      }
    }
  }
  ws.getRow(1).height = 22;
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: sorted.length + 1, column: 3 } };
  return Buffer.from(await wb.xlsx.writeBuffer());
}

module.exports = { buildExcel, sortOrders, bbcOrders, fileNameFor };
