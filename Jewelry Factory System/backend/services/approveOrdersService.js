/**
 * Approved orders for the Approve Date mail (read-only, SELECT only).
 *
 * Source: dbGeneration.dbo.OrdHD (header of the order; one row per order). An order counts as approved by Production when
 * ProAppvStatus = 'Y'. The round it belongs to comes from OrdHD.CreateDate (a time stamp written once per approval batch),
 * because ProAppvDate holds a date only. Money is the header total: SumOrdExchAmnt = the amount in USD,
 * SumOrdAmnt = the amount in the order currency (EUR orders: CurrCode = 'EUR').
 * Data boundary: no write, no stored procedure, no new SQL object. Grouping and totals are calculated here in Node.
 * Silver weight: the lines of those orders in OrdRecDT (the table before approval, found by order number) with ItemMat = 'S' (silver items),
 * ItemQty x SilverWeight added up per order. This is what the legacy mail reads (15 Dec 2026: 95,620.78 g and 560.83 g, exact). OrdDT is not used
 * first, because the legacy approve step re-reads SilverWeight from the item master when it copies the lines, so OrdDT can be higher (98,727.77 g).
 * An order with no OrdRecDT line falls back to its OrdDT lines. The sum is done here in Node.
 * Customers are shown by code only (never the name).
 */
const { getPool, sql } = require('../db');
const { queryWithDeadlockRetry } = require('../utils/deadlockRetry');

const DEFAULT_EXCLUDE_FROM_TOTALS = ['BBT']; // BBT = goods returned by the customer, not new demand (docs/database/order-prefixes.md)
// BBP = pre-production orders: the legacy mail lists them and counts them in Total Order but leaves their pieces out of Total Quantity (16 Dec 2026: 5 orders, 1,738 pcs)
const DEFAULT_EXCLUDE_FROM_QTY = ['BBP'];

const SILVER_CHUNK = 500; // order numbers per OrdRecDT query (SQL Server allows 2,100 parameters)

const cents = (value) => Math.round(value * 100) / 100;

const num = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

/**
 * @param {{ from: string, to: string }} window  'YYYY-MM-DD HH:MM:SS' Thai time, from exclusive, to inclusive
 * @returns {Promise<{ orderNo: string, customer: string, currency: string, qty: number, amountOrder: number, amountUsd: number, silverG: number, createdAt: string }[]>}
 *   sorted by order number
 */
async function readApprovedOrders({ from, to }) {
  const pool = await getPool();
  const bind = () => pool.request()
    .input('fromAt', sql.VarChar(19), from)
    .input('toAt', sql.VarChar(19), to);
  const result = await queryWithDeadlockRetry(
    bind,
    `SELECT h.OrdID, h.OrdNo, h.CustCode, h.CurrCode, h.SumOrdQty, h.SumOrdAmnt, h.SumOrdExchAmnt,
            CONVERT(varchar(19), h.CreateDate, 120) AS CreatedAt
       FROM OrdHD h WITH (NOLOCK)
      WHERE h.ProAppvStatus = 'Y'
        AND h.CreateDate >  CONVERT(datetime, @fromAt, 120)
        AND h.CreateDate <= CONVERT(datetime, @toAt, 120)`,
    'approve date orders',
  );
  // Silver of the orders, first source: OrdRecDT (what the legacy mail reads), found by order number, added up per order in SQL
  const orderNos = [...new Set(result.recordset.map((r) => String(r.OrdNo || '').trim()).filter(Boolean))];
  const silverByNo = new Map();
  for (let i = 0; i < orderNos.length; i += SILVER_CHUNK) {
    const part = orderNos.slice(i, i + SILVER_CHUNK);
    const marks = part.map((no, k) => `@o${k}`);
    const rec = await queryWithDeadlockRetry(
      () => {
        const req = pool.request();
        part.forEach((no, k) => req.input(`o${k}`, sql.VarChar(20), no));
        return req;
      },
      `SELECT OrdNo, SUM(SilverWeight * ItemQty) AS SilverG
         FROM OrdRecDT WITH (NOLOCK)
        WHERE ItemMat = 'S'
          AND OrdNo IN (${marks.join(', ')})
        GROUP BY OrdNo`,
      'approve date silver (OrdRecDT)',
    );
    for (const r of rec.recordset) silverByNo.set(String(r.OrdNo || '').trim(), num(r.SilverG));
  }
  // Second source, only for orders OrdRecDT has no silver line for: the OrdDT lines of the approved order
  const missing = new Set(result.recordset.filter((r) => !silverByNo.has(String(r.OrdNo || '').trim())).map((r) => r.OrdID));
  const silverById = new Map();
  if (missing.size > 0) {
    const lines = await queryWithDeadlockRetry(
      bind,
      `SELECT d.OrdID, d.ItemQty, d.SilverWeight
         FROM OrdHD h WITH (NOLOCK)
         JOIN OrdDT d WITH (NOLOCK) ON d.OrdID = h.OrdID
        WHERE h.ProAppvStatus = 'Y'
          AND h.CreateDate >  CONVERT(datetime, @fromAt, 120)
          AND h.CreateDate <= CONVERT(datetime, @toAt, 120)
          AND d.ItemMat = 'S'`,
      'approve date silver lines (OrdDT fallback)',
    );
    for (const l of lines.recordset) {
      if (missing.has(l.OrdID)) silverById.set(l.OrdID, (silverById.get(l.OrdID) || 0) + num(l.ItemQty) * num(l.SilverWeight));
    }
  }
  return result.recordset
    .map((r) => ({
      orderNo: String(r.OrdNo || '').trim(),
      customer: String(r.CustCode || '').trim(),
      currency: String(r.CurrCode || '').trim().toUpperCase(),
      qty: num(r.SumOrdQty),
      amountOrder: num(r.SumOrdAmnt),
      amountUsd: num(r.SumOrdExchAmnt),
      silverG: cents(silverByNo.has(String(r.OrdNo || '').trim()) ? silverByNo.get(String(r.OrdNo || '').trim()) : (silverById.get(r.OrdID) || 0)),
      createdAt: r.CreatedAt,
    }))
    .sort((a, b) => a.orderNo.localeCompare(b.orderNo) || a.createdAt.localeCompare(b.createdAt));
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

module.exports = { readApprovedOrders, summarize, DEFAULT_EXCLUDE_FROM_TOTALS, DEFAULT_EXCLUDE_FROM_QTY };
