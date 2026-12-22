/**
 * Orders for the Approve Date mail (read-only, SELECT only).
 *
 * Source: dbGeneration.dbo.OrdRecHD (the order header BEFORE the manager approves; the legacy manager step then copies the order into OrdHD).
 * An order belongs to the mail once Sales has approved it (SalesAppvStatus = 'Y', SalesAppvDate = the day, which holds a date only).
 * Nothing here looks at OrdHD.CreateDate, ProAppvStatus or whether the manager has clicked yet: the legacy mail is made right after Sales
 * finishes and before the manager approves (18 Dec 2026: Sales 11:51-12:02, mail 12:04, manager 13:01), and CreateDate is rewritten when a
 * batch is approved again (22 orders approved on 15 Dec were stamped 16 Dec 08:43). Which orders were already mailed is the ledger's job
 * (jobs/approveLedger.js); this file only reads.
 * Orders Sales Assistant or ADMINISTRATOR approved (BBI/BBD one-click orders: all three approval steps within a second) never wait in the manager's
 * queue and are not in the legacy mail, so they are left out (config skipSalesApprovers). Checked against the legacy mails of 10, 15, 16, 17 and
 * 18 Dec 2026 (orders, pieces, dollars and silver weight exact).
 * Money is the header total: SumOrdExchAmnt = the amount in USD, SumOrdAmnt = the amount in the order currency (EUR orders: CurrCode = 'EUR').
 * Data boundary: no write, no stored procedure, no new SQL object. Filtering, grouping and totals are done here in Node.
 * Silver weight: the lines of those orders in OrdRecDT (found by order number) with ItemMat = 'S' (silver items), ItemQty x SilverWeight added up
 * per order. This is what the legacy mail reads (15 Dec 2026: 95,620.78 g and 560.83 g; 16 Dec 1,246.71 g; 17 Dec 811.90 g; 18 Dec 3,850.69 g, all exact).
 * Customers are shown by code only (never the name).
 */
const { getPool, sql } = require('../db');
const { queryWithDeadlockRetry } = require('../utils/deadlockRetry');

const DEFAULT_EXCLUDE_FROM_TOTALS = ['BBT']; // BBT = goods returned by the customer, not new demand (docs/database/order-prefixes.md)
// BBP = pre-production orders: the legacy mail lists them and counts them in Total Order but leaves their pieces out of Total Quantity (16 Dec 2026: 5 orders, 1,738 pcs)
const DEFAULT_EXCLUDE_FROM_QTY = ['BBP'];
// Sales approvers whose orders skip the manager's queue (all three steps in one click); the legacy mail never lists them
const DEFAULT_SKIP_SALES_APPROVERS = ['Sales Assistant', 'ADMINISTRATOR'];

const SILVER_CHUNK = 500; // order numbers per OrdRecDT query (SQL Server allows 2,100 parameters)

const cents = (value) => Math.round(value * 100) / 100;

const num = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

/**
 * Pure step: header rows -> orders. One row per order number (the key is not unique, the first row wins), the orders approved by a
 * skipped approver are counted in `skipped` and dropped, the rest is sorted by order number. Silver is added by the caller.
 * @param {{ OrdNo: string, CustCode: string, CurrCode: string, SumOrdQty: number, SumOrdAmnt: number, SumOrdExchAmnt: number, SalesAppvBy: string }[]} rows
 * @param {string[]} skipApprovers  names (case does not matter)
 */
function queueFromRows(rows, skipApprovers = DEFAULT_SKIP_SALES_APPROVERS) {
  const skip = new Set(skipApprovers.map((n) => String(n).trim().toLowerCase()));
  const seen = new Set();
  const orders = [];
  let skipped = 0;
  for (const r of rows) {
    const orderNo = String(r.OrdNo || '').trim();
    if (!orderNo || seen.has(orderNo)) continue;
    seen.add(orderNo);
    if (skip.has(String(r.SalesAppvBy || '').trim().toLowerCase())) { skipped += 1; continue; }
    orders.push({
      orderNo,
      customer: String(r.CustCode || '').trim(),
      currency: String(r.CurrCode || '').trim().toUpperCase(),
      qty: num(r.SumOrdQty),
      amountOrder: num(r.SumOrdAmnt),
      amountUsd: num(r.SumOrdExchAmnt),
      silverG: 0,
    });
  }
  orders.sort((a, b) => a.orderNo.localeCompare(b.orderNo));
  return { orders, skipped };
}

/**
 * Every order Sales approved on or after `since` (the ledger decides which of them were already mailed).
 * @param {{ since: string, skipApprovers?: string[] }} options  since = 'YYYY-MM-DD' (Thai date)
 * @returns {Promise<{ orders: { orderNo: string, customer: string, currency: string, qty: number, amountOrder: number, amountUsd: number, silverG: number }[], skipped: number }>}
 */
async function readSalesApprovedOrders({ since, skipApprovers = DEFAULT_SKIP_SALES_APPROVERS }) {
  const pool = await getPool();
  const header = await queryWithDeadlockRetry(
    () => pool.request().input('since', sql.VarChar(10), since),
    `SELECT OrdNo, CustCode, CurrCode, SumOrdQty, SumOrdAmnt, SumOrdExchAmnt, SalesAppvBy
       FROM OrdRecHD WITH (NOLOCK)
      WHERE SalesAppvStatus = 'Y'
        AND SalesAppvDate >= CONVERT(datetime, @since, 120)`,
    'approve date orders (OrdRecHD)',
  );
  const { orders, skipped } = queueFromRows(header.recordset, skipApprovers);
  for (let i = 0; i < orders.length; i += SILVER_CHUNK) {
    const part = orders.slice(i, i + SILVER_CHUNK);
    const marks = part.map((o, k) => `@o${k}`);
    const rec = await queryWithDeadlockRetry(
      () => {
        const req = pool.request();
        part.forEach((o, k) => req.input(`o${k}`, sql.VarChar(20), o.orderNo));
        return req;
      },
      `SELECT OrdNo, SUM(SilverWeight * ItemQty) AS SilverG
         FROM OrdRecDT WITH (NOLOCK)
        WHERE ItemMat = 'S'
          AND OrdNo IN (${marks.join(', ')})
        GROUP BY OrdNo`,
      'approve date silver (OrdRecDT)',
    );
    const byNo = new Map(rec.recordset.map((r) => [String(r.OrdNo || '').trim(), num(r.SilverG)]));
    for (const o of part) o.silverG = cents(byNo.get(o.orderNo) || 0);
  }
  return { orders, skipped };
}

/**
 * Totals of the summary block. "Total Order" counts every order; quantity, silver weight and the amounts leave out the order prefixes in
 * `excludeFromTotals` (default BBT), which is how the legacy mail of 10 Dec 2026 adds up (29 orders, 9,004 pcs, $134,987.55).
 * Quantity alone also leaves out the prefixes in `excludeFromQty` (default BBP); their amounts and silver weight still count (16 Dec 2026: 41 orders, 3,660 pcs).
 * The two currencies are never mixed (decided 2026-12-18, no conversion): USD total = SumOrdExchAmnt of the orders that are not EUR;
 * EUR total = SumOrdAmnt (the order's own currency) of the orders whose CurrCode is EUR. eurOrders = how many EUR orders were counted,
 * so the mail and the page show the EUR amount only when there is one.
 */
function summarize(orders, excludeFromTotals = DEFAULT_EXCLUDE_FROM_TOTALS, excludeFromQty = DEFAULT_EXCLUDE_FROM_QTY) {
  const excluded = excludeFromTotals.map((p) => String(p).toUpperCase());
  const qtyExcluded = excludeFromQty.map((p) => String(p).toUpperCase());
  let qty = 0;
  let usd = 0;
  let eur = 0;
  let eurOrders = 0;
  let silver = 0;
  let leftOut = 0;
  let leftOutQty = 0;
  for (const o of orders) {
    if (excluded.some((p) => o.orderNo.toUpperCase().startsWith(p))) { leftOut += 1; continue; }
    if (qtyExcluded.some((p) => o.orderNo.toUpperCase().startsWith(p))) leftOutQty += 1;
    else qty += o.qty;
    silver += o.silverG || 0;
    if (o.currency === 'EUR') { eur += o.amountOrder; eurOrders += 1; } else usd += o.amountUsd;
  }
  return { orders: orders.length, qty: Math.round(qty), usd: cents(usd), eur: cents(eur), eurOrders, silverG: cents(silver), leftOutOfTotals: leftOut, excludedPrefixes: excluded, leftOutOfQty: leftOutQty, qtyExcludedPrefixes: qtyExcluded };
}

module.exports = { readSalesApprovedOrders, queueFromRows, summarize, DEFAULT_EXCLUDE_FROM_TOTALS, DEFAULT_EXCLUDE_FROM_QTY, DEFAULT_SKIP_SALES_APPROVERS };
