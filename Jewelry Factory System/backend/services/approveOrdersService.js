/**
 * Approved orders for the Approve Date mail (read-only, SELECT only).
 *
 * Source: dbGeneration.dbo.OrdHD (header of the order; one row per order). An order counts as approved by Production when
 * ProAppvStatus = 'Y'. The round it belongs to comes from OrdHD.CreateDate (a time stamp written once per approval batch),
 * because ProAppvDate holds a date only. Money is the header total: SumOrdExchAmnt = the amount in USD,
 * SumOrdAmnt = the amount in the order currency (EUR orders: CurrCode = 'EUR').
 * Data boundary: no write, no stored procedure, no new SQL object. Grouping and totals are calculated here in Node.
 * Silver weight: the lines of those orders (OrdDT, joined by OrdID) with ItemMat = 'S' (silver items), ItemQty x SilverWeight added up per order
 * (matches the legacy mail: 811.90 g on 17 Dec 2026 and 4,858.98 g on 10 Dec 2026). The sum is done here in Node.
 * Customers are shown by code only (never the name).
 */
const { getPool, sql } = require('../db');
const { queryWithDeadlockRetry } = require('../utils/deadlockRetry');

const DEFAULT_EXCLUDE_FROM_TOTALS = ['BBT']; // BBT = goods returned by the customer, not new demand (docs/database/order-prefixes.md)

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
  // Silver items of the same orders: one row per line, added up per order below
  const lines = await queryWithDeadlockRetry(
    bind,
    `SELECT d.OrdID, d.ItemQty, d.SilverWeight
       FROM OrdHD h WITH (NOLOCK)
       JOIN OrdDT d WITH (NOLOCK) ON d.OrdID = h.OrdID
      WHERE h.ProAppvStatus = 'Y'
        AND h.CreateDate >  CONVERT(datetime, @fromAt, 120)
        AND h.CreateDate <= CONVERT(datetime, @toAt, 120)
        AND d.ItemMat = 'S'`,
    'approve date silver lines',
  );
  const silverByOrder = new Map();
  for (const l of lines.recordset) silverByOrder.set(l.OrdID, (silverByOrder.get(l.OrdID) || 0) + num(l.ItemQty) * num(l.SilverWeight));
  return result.recordset
    .map((r) => ({
      orderNo: String(r.OrdNo || '').trim(),
      customer: String(r.CustCode || '').trim(),
      currency: String(r.CurrCode || '').trim().toUpperCase(),
      qty: num(r.SumOrdQty),
      amountOrder: num(r.SumOrdAmnt),
      amountUsd: num(r.SumOrdExchAmnt),
      silverG: cents(silverByOrder.get(r.OrdID) || 0),
      createdAt: r.CreatedAt,
    }))
    .sort((a, b) => a.orderNo.localeCompare(b.orderNo) || a.createdAt.localeCompare(b.createdAt));
}

/**
 * Totals of the summary block. "Total Order" counts every order; quantity, silver weight and the amounts leave out the order prefixes in
 * `excludeFromTotals` (default BBT), which is how the legacy mail of 10 Dec 2026 adds up (29 orders, 9,004 pcs, $134,987.55).
 * USD total = SumOrdExchAmnt; EUR total = SumOrdAmnt of the orders whose CurrCode is EUR.
 */
function summarize(orders, excludeFromTotals = DEFAULT_EXCLUDE_FROM_TOTALS) {
  const excluded = excludeFromTotals.map((p) => String(p).toUpperCase());
  let qty = 0;
  let usd = 0;
  let eur = 0;
  let silver = 0;
  let leftOut = 0;
  for (const o of orders) {
    if (excluded.some((p) => o.orderNo.toUpperCase().startsWith(p))) { leftOut += 1; continue; }
    qty += o.qty;
    silver += o.silverG || 0;
    usd += o.amountUsd;
    if (o.currency === 'EUR') eur += o.amountOrder;
  }
  return { orders: orders.length, qty: Math.round(qty), usd: cents(usd), eur: cents(eur), silverG: cents(silver), leftOutOfTotals: leftOut, excludedPrefixes: excluded };
}

module.exports = { readApprovedOrders, summarize, DEFAULT_EXCLUDE_FROM_TOTALS };
