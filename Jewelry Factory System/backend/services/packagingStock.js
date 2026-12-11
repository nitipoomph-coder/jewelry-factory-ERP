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


function addDays(ymd, days) {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/**
 * @param {object} pool
 * @param {string} today YYYY-MM-DD (server local date)
 * @returns {Promise<{asOf:string, recentDays:number, rows:Array, counts:object}>}
 */
async function loadPackagingStock(pool, today) {
  const plain = () => pool.request();
  const masterRes = await queryWithDeadlockRetry(plain, `
    SELECT RTRIM(m.PackCode) AS Code, RTRIM(m.Type) AS Type, RTRIM(m.PackDes) AS Descr, RTRIM(m.PackUnit) AS Unit,
      m.Min_Stock, RTRIM(m.Active) AS Active
    FROM ${COST}Packaging_MasterFile m WITH (NOLOCK)
    WHERE ISNULL(m.Min_Stock, 0) > 0 AND ISNULL(m.PackCode, '') <> ''`, 'packaging stock master');
  const codes = masterRes.recordset.map(r => r.Code);
  if (codes.length === 0) return { asOf: today, recentDays: RECENT_DAYS, rows: [], counts: { low: 0, negative: 0, noRecord: 0, ok: 0 } };

  const params = codes.map((_, i) => `@c${i}`).join(', ');
  const withCodes = (extra) => () => {
    const req = pool.request();
    codes.forEach((c, i) => req.input(`c${i}`, sql.VarChar(40), c));
    if (extra) extra(req);
    return req;
  };
  const recentFrom = addDays(today, -RECENT_DAYS);
  const poFrom = addDays(today, -PO_LOOKBACK_DAYS);

  const [moveRes, poRes] = await Promise.all([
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
  ]);

  const moves = new Map(moveRes.recordset.map(r => [r.Code, r]));
  const posByCode = new Map();
  for (const r of poRes.recordset) {
    if (arrivalOf(r).arrived) continue; // arrived (tracking date, note or done) although the document is not closed yet
    if (!posByCode.has(r.Code)) posByCode.set(r.Code, []);
    posByCode.get(r.Code).push(r);
  }

  const counts = { low: 0, negative: 0, noRecord: 0, ok: 0 };
  const rows = masterRes.recordset.map(m => {
    const mv = moves.get(m.Code);
    const minStock = num(m.Min_Stock);
    const balance = mv ? num(mv.InQty) - num(mv.OutQty) : null;
    let state = 'ok';
    if (!mv) state = 'noRecord';
    else if (balance < 0) state = 'negative';
    else if (balance < minStock) state = 'low';
    counts[state] += 1;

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
    };
  });

  // Worst first: how far under the minimum (negative balance counts as empty), then code
  const ratio = (r) => (r.balance == null ? 2 : Math.max(r.balance, 0) / r.minStock);
  rows.sort((a, b) => ratio(a) - ratio(b) || a.code.localeCompare(b.code));
  return { asOf: today, recentDays: RECENT_DAYS, poLookbackDays: PO_LOOKBACK_DAYS, rows, counts };
}

module.exports = { loadPackagingStock };
