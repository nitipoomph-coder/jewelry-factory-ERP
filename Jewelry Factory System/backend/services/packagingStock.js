/**
 * Packaging stock against the minimum set in the packaging master (CostDB.Packaging_MasterFile.Min_Stock).
 * Answers "which packaging should purchasing look at?" without any per-order quantity (docs section 22).
 * Read-only: SELECT ... WITH (NOLOCK) only, parameterized lists; the balance is received minus issued
 * (PKInStockDT - PKOutStockDT, no balance table exists for PK).
 */

const { sql } = require('../db');
const { queryWithDeadlockRetry } = require('../utils/deadlockRetry');

const { INV, COST, trim, num, ymdOf } = require('./materialSearchShared');
const { arrivalOf } = require('../utils/pkTracking');
const RECENT_DAYS = 90;       // "in use": issued within this many days
const PO_LOOKBACK_DAYS = 365; // purchase lines older than this are not read (stale open documents)
const PO_DOCS_SHOWN = 4;
const ORDER_LINES_SHOWN = 300; // order lines listed for one code (the count is always the full count)
const EXCLUDED_PREFIXES = "('BBL', 'BBD', 'BBI', 'BBP')"; // same exclusion as the readiness page and Production Forecast

// An order line "uses" a code when the standard packaging list of its item and ship-to holds the code (docs section 22).
// Only open lines count: order not closed and the line not finished. Reference only: the list has no quantity.
const STANDARD_USE_FROM = `
  FROM ${COST}Item_Package p WITH (NOLOCK)
  INNER JOIN OrdHD h WITH (NOLOCK) ON RTRIM(h.CustMultiAddr) = RTRIM(p.CustMultiAddr)
  INNER JOIN OrdDT d WITH (NOLOCK) ON d.OrdNo = h.OrdNo AND RTRIM(d.ItemNo) = RTRIM(p.GoodCode)`;
const STANDARD_USE_OPEN = `
  AND ISNULL(h.CloseStatus, '') <> 'Y' AND ISNULL(d.FinishQty, 0) < ISNULL(d.ItemQty, 0)
  AND LEFT(h.OrdNo, 3) NOT IN ${EXCLUDED_PREFIXES}`;


function addDays(ymd, days) {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/**
 * @param {object} pool
 * @param {string} today YYYY-MM-DD (server local date)
 * @returns {Promise<{asOf:string, recentDays:number, rows:Array, noMinRows:Array, counts:object}>}
 *   rows = codes with a minimum; noMinRows = active codes issued in the last RECENT_DAYS days that have NO minimum
 *   (the page cannot watch them; the minimum is kept in the Item Cost program, so nothing is guessed here)
 */
async function loadPackagingStock(pool, today) {
  const plain = () => pool.request();
  const recentFrom = addDays(today, -RECENT_DAYS);
  const poFrom = addDays(today, -PO_LOOKBACK_DAYS);
  const masterRes = await queryWithDeadlockRetry(plain, `
    SELECT RTRIM(m.PackCode) AS Code, RTRIM(m.Type) AS Type, RTRIM(m.PackDes) AS Descr, RTRIM(m.PackUnit) AS Unit,
      m.Min_Stock, RTRIM(m.Active) AS Active
    FROM ${COST}Packaging_MasterFile m WITH (NOLOCK)
    WHERE ISNULL(m.Min_Stock, 0) > 0 AND ISNULL(m.PackCode, '') <> ''`, 'packaging stock master');
  // Active codes issued in the last RECENT_DAYS days with no minimum set (Min_Stock empty or 0)
  const noMinRes = await queryWithDeadlockRetry(() => pool.request().input('recentFrom', sql.Date, recentFrom), `
    SELECT RTRIM(m.PackCode) AS Code, RTRIM(m.Type) AS Type, RTRIM(m.PackDes) AS Descr, RTRIM(m.PackUnit) AS Unit,
      m.Min_Stock, RTRIM(m.Active) AS Active
    FROM ${COST}Packaging_MasterFile m WITH (NOLOCK)
    WHERE ISNULL(m.Min_Stock, 0) <= 0 AND ISNULL(m.PackCode, '') <> '' AND UPPER(RTRIM(ISNULL(m.Active, ''))) = 'Y'
      AND EXISTS (
        SELECT 1 FROM ${INV}PKOutStockDT d WITH (NOLOCK)
        INNER JOIN ${INV}PKOutStockHD h WITH (NOLOCK) ON h.OutStockID = d.OutStockID
        WHERE RTRIM(d.GoodCode) = RTRIM(m.PackCode) AND ISNULL(d.GoodQty, 0) > 0 AND h.DocuDate >= @recentFrom)`, 'packaging stock no minimum');
  const minMasters = masterRes.recordset;
  const noMinMasters = noMinRes.recordset;
  const codes = [...minMasters, ...noMinMasters].map(r => r.Code);
  if (codes.length === 0) return { asOf: today, recentDays: RECENT_DAYS, rows: [], noMinRows: [], counts: { low: 0, negative: 0, noRecord: 0, ok: 0 } };

  const params = codes.map((_, i) => `@c${i}`).join(', ');
  const withCodes = (extra) => () => {
    const req = pool.request();
    codes.forEach((c, i) => req.input(`c${i}`, sql.VarChar(40), c));
    if (extra) extra(req);
    return req;
  };

  const [moveRes, poRes, useRes] = await Promise.all([
    queryWithDeadlockRetry(withCodes(req => req.input('recentFrom', sql.Date, recentFrom)), `
      SELECT x.Code, SUM(x.InQty) AS InQty, SUM(x.OutQty) AS OutQty, COUNT(*) AS Movements,
        MAX(CASE WHEN x.OutQty > 0 THEN x.DocDate END) AS LastOut,
        SUM(CASE WHEN x.OutQty > 0 AND x.DocDate >= @recentFrom THEN x.OutQty ELSE 0 END) AS RecentOut
      FROM (
        SELECT RTRIM(d.GoodCode) AS Code, ISNULL(d.GoodQty, 0) AS InQty, 0 AS OutQty, h.DocuDate AS DocDate
        FROM ${INV}PKInStockDT d WITH (NOLOCK)
        INNER JOIN ${INV}PKInStockHD h WITH (NOLOCK) ON h.InStockID = d.InStockID
        WHERE RTRIM(d.GoodCode) IN (${params})
        UNION ALL
        SELECT RTRIM(d.GoodCode), 0, ISNULL(d.GoodQty, 0), h.DocuDate
        FROM ${INV}PKOutStockDT d WITH (NOLOCK)
        INNER JOIN ${INV}PKOutStockHD h WITH (NOLOCK) ON h.OutStockID = d.OutStockID
        WHERE RTRIM(d.GoodCode) IN (${params})
      ) x
      GROUP BY x.Code`, 'packaging stock movements'),
    // A PK purchase line has no received quantity: it is open while its document is not closed (status Y) and its tracking
    // (found by document + pack code, ListNo is 0 for cards and boxes) shows no arrival. Arrival is decided below.
    queryWithDeadlockRetry(withCodes(req => req.input('poFrom', sql.Date, poFrom)), `
      SELECT RTRIM(d.GoodCode) AS Code, RTRIM(h.DocuNo) AS DocuNo, d.ListNo, ISNULL(d.GoodQty, 0) AS Qty, h.DocuDate, h.DeliDate,
        t.ETA, t.EstArrivalCLLDate, t.ArrivalCLLDate, t.IsDone
      FROM ${INV}PKPurStockDT d WITH (NOLOCK)
      INNER JOIN ${INV}PKPurStockHD h WITH (NOLOCK) ON h.PurStockID = d.PurStockID
      OUTER APPLY (
        SELECT TOP 1 pt.ETA, pt.EstArrivalCLLDate, pt.ArrivalCLLDate, pt.IsDone
        FROM ${INV}PKPendingTrack pt WITH (NOLOCK)
        WHERE RTRIM(pt.DocNo) = RTRIM(h.DocuNo) AND RTRIM(pt.PackCode) = RTRIM(d.GoodCode)
        ORDER BY pt.UpdatedAt DESC, pt.PendingID DESC
      ) t
      WHERE RTRIM(d.GoodCode) IN (${params})
        AND UPPER(RTRIM(ISNULL(h.DocuStatus, ''))) <> 'Y'
        AND h.DocuDate >= @poFrom`, 'packaging stock open POs'),
    // Open order lines whose standard list holds the code: distinct orders, those past the factory due date, earliest due date
    queryWithDeadlockRetry(withCodes(req => req.input('today', sql.Date, today)), `
      SELECT RTRIM(p.PackCode) AS Code, COUNT(DISTINCT RTRIM(h.OrdNo)) AS Orders,
        COUNT(DISTINCT CASE WHEN h.DueDate < @today THEN RTRIM(h.OrdNo) END) AS OverdueOrders, MIN(h.DueDate) AS FirstDue
      ${STANDARD_USE_FROM}
      WHERE RTRIM(p.PackCode) IN (${params}) ${STANDARD_USE_OPEN}
      GROUP BY RTRIM(p.PackCode)`, 'packaging stock order use'),
  ]);

  const moves = new Map(moveRes.recordset.map(r => [r.Code, r]));
  const uses = new Map(useRes.recordset.map(r => [r.Code, r]));
  const posByCode = new Map();
  for (const r of poRes.recordset) {
    if (arrivalOf(r).arrived) continue; // arrived (tracking date, note or done) although the document is not closed yet
    if (!posByCode.has(r.Code)) posByCode.set(r.Code, []);
    posByCode.get(r.Code).push(r);
  }

  const counts = { low: 0, negative: 0, noRecord: 0, ok: 0 };
  const buildRow = (m) => {
    const mv = moves.get(m.Code);
    const minStock = num(m.Min_Stock);
    const balance = mv ? num(mv.InQty) - num(mv.OutQty) : null;
    let state = 'ok';
    if (!mv) state = 'noRecord';
    else if (balance < 0) state = 'negative';
    else if (balance < minStock) state = 'low';

    const pos = (posByCode.get(m.Code) || []).slice().sort((a, b) => {
      const da = ymdOf(a.DeliDate) || '9999', db = ymdOf(b.DeliDate) || '9999';
      return da < db ? -1 : da > db ? 1 : trim(a.DocuNo).localeCompare(trim(b.DocuNo)) || num(a.ListNo) - num(b.ListNo);
    });
    const dueDates = pos.map(p => ymdOf(p.DeliDate)).filter(Boolean);
    return {
      code: m.Code,
      type: trim(m.Type),
      desc: trim(m.Descr).replace(/\s+/g, ' '),
      unit: trim(m.Unit),
      active: trim(m.Active).toUpperCase() === 'Y',
      minStock,
      balance,
      state,
      recentOut: mv ? num(mv.RecentOut) : 0,
      lastOut: mv ? ymdOf(mv.LastOut) : null,
      // "In use" = issued in the last RECENT_DAYS days; unused and inactive codes stay in the data but are hidden by default
      inUse: Boolean(mv) && num(mv.RecentOut) > 0,
      poLines: pos.length,
      poQty: pos.reduce((s, p) => s + num(p.Qty), 0),
      poNextDue: dueDates.length ? dueDates[0] : null,
      poOverdueLines: pos.filter(p => ymdOf(p.DeliDate) && ymdOf(p.DeliDate) < today).length,
      poDocs: [...new Set(pos.map(p => trim(p.DocuNo)))].slice(0, PO_DOCS_SHOWN),
      poDocsMore: new Set(pos.map(p => trim(p.DocuNo))).size > PO_DOCS_SHOWN,
      // Open orders whose standard packaging list holds this code (0 = none found; the standard covers only part of the items)
      orders: uses.has(m.Code) ? num(uses.get(m.Code).Orders) : 0,
      overdueOrders: uses.has(m.Code) ? num(uses.get(m.Code).OverdueOrders) : 0,
      firstDue: uses.has(m.Code) ? ymdOf(uses.get(m.Code).FirstDue) : null,
    };
  };
  const rows = minMasters.map(buildRow);
  rows.forEach(r => { counts[r.state] += 1; });
  // No minimum: lowest balance first (a negative balance reads "Not verified"), then code; no state counts
  const noMinRows = noMinMasters.map(buildRow);
  noMinRows.sort((a, b) => (a.balance ?? 0) - (b.balance ?? 0) || a.code.localeCompare(b.code));

  // Worst first: how far under the minimum (negative balance counts as empty), then code
  const ratio = (r) => (r.balance == null ? 2 : Math.max(r.balance, 0) / r.minStock);
  rows.sort((a, b) => ratio(a) - ratio(b) || a.code.localeCompare(b.code));
  return { asOf: today, recentDays: RECENT_DAYS, poLookbackDays: PO_LOOKBACK_DAYS, rows, noMinRows, counts };
}

/**
 * Open order lines whose standard packaging list holds the code, earliest factory due date first.
 * @param {object} pool
 * @param {string} code packaging code
 * @param {string} today YYYY-MM-DD
 * @returns {Promise<{code:string, orders:number, lines:number, shown:number, rows:Array}>}
 */
async function loadPackagingOrders(pool, code, today) {
  const build = () => pool.request()
    .input('code', sql.VarChar(40), code)
    .input('today', sql.Date, today)
    .input('top', sql.Int, ORDER_LINES_SHOWN);
  const [listRes, totalRes] = await Promise.all([
    // One row per order line (the standard can repeat a slot for one ship-to: DISTINCT)
    queryWithDeadlockRetry(build, `
      SELECT DISTINCT TOP (@top) RTRIM(h.OrdNo) AS OrdNo, d.OrdLineNo, RTRIM(d.ItemNo) AS ItemNo, RTRIM(h.CustCode) AS CustCode,
        RTRIM(h.CustMultiAddr) AS ShipTo, ISNULL(d.ItemQty, 0) AS ItemQty, ISNULL(d.FinishQty, 0) AS FinishQty,
        h.DueDate, RTRIM(p.Part_no) AS Slot
      ${STANDARD_USE_FROM}
      WHERE RTRIM(p.PackCode) = @code ${STANDARD_USE_OPEN}
      ORDER BY h.DueDate, RTRIM(h.OrdNo), d.OrdLineNo`, 'packaging order use list'),
    queryWithDeadlockRetry(build, `
      SELECT COUNT(DISTINCT RTRIM(h.OrdNo)) AS Orders, COUNT(DISTINCT RTRIM(h.OrdNo) + '|' + CAST(d.OrdLineNo AS VARCHAR(12))) AS Lines
      ${STANDARD_USE_FROM}
      WHERE RTRIM(p.PackCode) = @code ${STANDARD_USE_OPEN}`, 'packaging order use total'),
  ]);
  const rows = listRes.recordset.map(r => {
    const due = ymdOf(r.DueDate);
    return {
      ordNo: r.OrdNo, lineNo: num(r.OrdLineNo), itemNo: r.ItemNo, custCode: r.CustCode || '', shipTo: r.ShipTo || '',
      qtyLeft: Math.max(num(r.ItemQty) - num(r.FinishQty), 0), dueDate: due, overdue: Boolean(due) && due < today, slot: r.Slot || '',
    };
  });
  const t = totalRes.recordset[0] || {};
  return { code, orders: num(t.Orders), lines: num(t.Lines), shown: rows.length, rows };
}

module.exports = { loadPackagingStock, loadPackagingOrders };
