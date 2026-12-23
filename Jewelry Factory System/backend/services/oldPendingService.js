/**
 * Old Pending Orders for the Friday mail (read-only, SELECT only).
 *
 * Source: dbGeneration OrdHD (one row per order) joined to OrdDT (the lines), the same tables the legacy order summary form reads
 * (view VOrdSum behind the stored procedure ORD_Show_OrdPen_OrdSum, read on 2026-12-22). This file does not call that procedure
 * and does not touch the view: it runs one SELECT with the same rules and a fixed list of order prefixes.
 * Rules copied from the legacy form:
 *   - the order is not closed: OrdHD.CloseStatus = 'N' (this is the legacy "pending")
 *   - cancelled lines are left out: OrdDT.ItemStatus <> 'C'
 *   - Qty = SUM(ItemQty), Balance = SUM(QCQty) - SUM(ItemQty), Status % = SUM(QCQty) / SUM(ItemQty) x 100 (QC based, as the legacy form)
 *   - Plan = OrdHD.PlanDate, Export = OrdHD.ExportDate (both are dates), Sales = OrdHD.SalesName (the header, not GMCust)
 *   - Amount = SUM(ISNULL(ItemExchAmnt, ItemAmnt)) of the lines, in USD (ItemExchAmnt holds the USD amount; the same rule as Top Item Gallery)
 * Age window (decided 2026-12-22, 6 months and no upper limit since 2026-12-23): the order date is at least minMonths and at most maxMonths before the send date, counting back
 * from the send date (a Thai calendar date). maxMonths null = no upper limit.
 * Data boundary: SELECT on OrdHD and OrdDT only (WITH NOLOCK). No write, no stored procedure, no new SQL object.
 * Filtering by sales person and sorting are done here in Node. Customers appear by code only (never the name).
 */
const { getPool, sql } = require('../db');
const { queryWithDeadlockRetry } = require('../utils/deadlockRetry');
const { addDays, daysInMonth } = require('../jobs/thaiTime');

const PREFIX_PATTERN = /^[A-Za-z0-9]{1,6}$/;

/** 'YYYY-MM-DD' minus/plus whole months; a day that does not exist in the target month moves to its last day (31 Mar - 1 month = 28 Feb). */
function addMonths(dateThai, months) {
  const [y, m, d] = dateThai.split('-').map(Number);
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  const day = Math.min(d, daysInMonth(year, month));
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * The order dates the mail takes, as an inclusive range of Thai dates.
 * minMonths 3, maxMonths 5, send date 2026-12-25 -> from 2026-07-25 to 2026-09-25.
 * @returns {{ from: string|null, to: string }} from is null when there is no upper limit
 */
function ageWindow(dateThai, minMonths, maxMonths) {
  return { from: maxMonths === null || maxMonths === undefined ? null : addMonths(dateThai, -maxMonths), to: addMonths(dateThai, -minMonths) };
}

const num = (v) => (v === null || v === undefined ? 0 : Number(v));
const cents = (x) => Math.round(x * 100) / 100;
// A date the legacy form leaves empty can come as 1900-01-01: show nothing for anything before 2000
const dayOrNull = (v) => (typeof v === 'string' && v.length === 10 && v >= '2000-01-01' ? v : null);

/**
 * Orders of the given prefixes that are not closed and whose order date is inside the window, oldest first.
 * @param {{ dateThai: string, prefixes: string[], minMonths: number, maxMonths: number|null }} options
 * @returns {Promise<{ from: string|null, to: string, orders: { orderNo: string, customer: string, sales: string, po: string, orderDate: string, dueDate: string|null,
 *   planDate: string|null, exportDate: string|null, qty: number, balance: number, percent: number, amount: number }[] }>}
 */
async function readOldPendingOrders({ dateThai, prefixes, minMonths, maxMonths }) {
  if (!Array.isArray(prefixes) || !prefixes.length || !prefixes.every((p) => PREFIX_PATTERN.test(String(p)))) {
    throw new Error('prefixes must be a non-empty list of order prefixes such as ["BBC", "BBQ"]');
  }
  const { from, to } = ageWindow(dateThai, minMonths, maxMonths);
  const pool = await getPool();
  const marks = prefixes.map((_, i) => `h.OrdNo LIKE @p${i}`);
  const result = await queryWithDeadlockRetry(
    () => {
      const req = pool.request();
      prefixes.forEach((p, i) => req.input(`p${i}`, sql.VarChar(10), `${String(p).toUpperCase()}%`));
      req.input('toNext', sql.VarChar(10), addDays(to, 1));
      if (from) req.input('fromDate', sql.VarChar(10), from);
      return req;
    },
    `SELECT h.OrdNo, h.CustCode, h.SalesName, h.PONo,
            CONVERT(varchar(10), h.OrdDate, 120) AS OrdDay,
            CONVERT(varchar(10), h.DueDate, 120) AS DueDay,
            CONVERT(varchar(10), h.PlanDate, 120) AS PlanDay,
            CONVERT(varchar(10), h.ExportDate, 120) AS ExportDay,
            SUM(ISNULL(d.ItemQty, 0)) AS OrdQty,
            SUM(ISNULL(d.QCQty, 0)) AS QCQty,
            SUM(ISNULL(ISNULL(d.ItemExchAmnt, d.ItemAmnt), 0)) AS Amount
       FROM OrdHD h WITH (NOLOCK)
       JOIN OrdDT d WITH (NOLOCK) ON d.OrdNo = h.OrdNo
      WHERE h.CloseStatus = 'N'
        AND d.ItemStatus <> 'C'
        AND (${marks.join(' OR ')})
        AND h.OrdDate < CONVERT(datetime, @toNext, 120)
        ${from ? 'AND h.OrdDate >= CONVERT(datetime, @fromDate, 120)' : ''}
      GROUP BY h.OrdNo, h.CustCode, h.SalesName, h.PONo, h.OrdDate, h.DueDate, h.PlanDate, h.ExportDate`,
    'old pending orders (OrdHD, OrdDT)',
  );

  const orders = result.recordset.map((r) => {
    const qty = num(r.OrdQty);
    const qc = num(r.QCQty);
    return {
      orderNo: String(r.OrdNo || '').trim(),
      customer: String(r.CustCode || '').trim(),
      sales: String(r.SalesName || '').trim(),
      po: String(r.PONo || '').trim(),
      orderDate: String(r.OrdDay || ''),
      dueDate: dayOrNull(r.DueDay),
      planDate: dayOrNull(r.PlanDay),
      exportDate: dayOrNull(r.ExportDay),
      qty: cents(qty),
      balance: cents(qc - qty),
      percent: qty === 0 ? 0 : (qc / qty) * 100,
      amount: cents(num(r.Amount)),
    };
  });
  orders.sort(compareOrders);
  return { from, to, orders };
}

/** Oldest order date first; the same day goes by order number so the mail never changes order between two reads. */
function compareOrders(a, b) {
  if (a.orderDate !== b.orderDate) return a.orderDate < b.orderDate ? -1 : 1;
  return a.orderNo < b.orderNo ? -1 : a.orderNo > b.orderNo ? 1 : 0;
}

const norm = (s) => String(s || '').trim().toLowerCase();

// "sales": "*" in a group = every sales name that no other group lists (asked 2026-12-23: one mail with every team)
const ALL_SALES = '*';

/**
 * Splits the orders between the mail groups. A group owns the exact SalesName values in its `sales` list (case ignored).
 * A group whose list is ["*"] takes every order that no named group owns (readSettings allows at most one such group).
 * @param {object[]} orders
 * @param {{ name: string, sales: string[] }[]} groups
 * @returns {{ byGroup: Map<string, object[]>, unmatched: { sales: string, orders: number }[] }}
 *   unmatched = sales names no group owns, so an order never drops out unseen
 */
function assignToGroups(orders, groups) {
  const owner = new Map();
  let everyone = null;
  for (const g of groups) {
    for (const s of g.sales) {
      if (s === ALL_SALES) everyone = g.name;
      else owner.set(norm(s), g.name);
    }
  }
  const byGroup = new Map(groups.map((g) => [g.name, []]));
  const loose = new Map();
  for (const o of orders) {
    const name = owner.get(norm(o.sales)) || everyone;
    if (name) byGroup.get(name).push(o);
    else loose.set(o.sales || '(blank)', (loose.get(o.sales || '(blank)') || 0) + 1);
  }
  const unmatched = [...loose.entries()].map(([sales, count]) => ({ sales, orders: count })).sort((a, b) => (a.sales < b.sales ? -1 : a.sales > b.sales ? 1 : 0));
  return { byGroup, unmatched };
}

// addDays lives in jobs/thaiTime.js; kept in the exports for callers of this file
module.exports = { readOldPendingOrders, assignToGroups, ageWindow, addMonths, addDays, compareOrders, PREFIX_PATTERN, ALL_SALES };
