/**
 * Route:        GET /api/material-forecast
 * Page/Menu:    Material Readiness (menu id `material-forecast`, Production group) — admin only
 * Description:  Buckets open order lines by whether their findings (FD) and packaging (PK) are covered
 *               by stock on hand and open purchase orders, against the due date.
 * Data boundary: 100% READ-ONLY. SELECT ... WITH (NOLOCK) only, in a few bulk reads; allocation and
 *               bucketing run in memory (services/materialForecastService.js). Live data, no cache.
 *               dbGeneration (orders) + dbInventory (FD findings, PK packaging) through the same pool.
 * Design:       docs/modules/material-forecast.md
 */

const express = require('express');
const router = express.Router();
const { getPool, sql } = require('../db');
const { queryWithDeadlockRetry, isDeadlockError, DB_BUSY_MESSAGE } = require('../utils/deadlockRetry');
const { buildMaterialForecast } = require('../services/materialForecastService');
const { loadStandard } = require('../services/packagingStandard');
const { loadPackagingStock, loadPackagingOrders } = require('../services/packagingStock');
const { trackingDate, arrivalOf } = require('../utils/pkTracking');

const INV = 'dbInventory.dbo.';
const EXCLUDED_PREFIXES = "('BBL', 'BBD', 'BBI', 'BBP')"; // same exclusion as Production Forecast
const MAX_RANGE_DAYS = 731;
const DEFAULT_LEAD_DAYS = 7; // most vendors in FDVendorLeadTime use 7 days

// Whitelisted SQL fragments (never built from user text)
const DATE_COLUMNS = { factory: 'h.DueDate', customer: 'h.CustDueDate' };
const FACTORY_FILTERS = {
  ALL: '',
  FBE: "AND RTRIM(h.ProFac) IN ('FBD', 'FBE')",
  CLL: "AND (RTRIM(h.ProFac) = 'CLL' OR h.ProFac IS NULL OR RTRIM(h.ProFac) = '')",
};
const MATERIALS = ['both', 'findings', 'packaging'];

const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;
const ymdOf = (d) => (d instanceof Date && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : null);
const trim = (s) => (s == null ? '' : String(s).trim());
const num = (n) => Number(n) || 0;

/** Server-local calendar date as YYYY-MM-DD. */
function localToday() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function addDays(ymd, days) {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** ETA columns in FDPendingTrack are free text. Accepts YYYY-MM-DD and DD/MM/YYYY; anything else → null. */
function parseLooseDate(text) {
  const s = trim(text);
  if (!s) return null;
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}

const ORDER_LINE_COLUMNS = `
  RTRIM(h.OrdNo) AS OrdNo, d.OrdLineNo, RTRIM(d.ItemNo) AS ItemNo,
  ISNULL(d.ItemQty, 0) AS ItemQty, ISNULL(d.FinishQty, 0) AS FinishQty,
  RTRIM(h.CustCode) AS CustCode, RTRIM(h.CustMultiAddr) AS ShipTo, RTRIM(h.ProFac) AS ProFac, h.DueDate, h.CustDueDate`;

router.get('/', async (req, res) => {
  const t0 = Date.now();
  try {
    // ── Parameters ──
    const { dateFrom, dateTo } = req.query;
    const dateBasis = req.query.dateBasis === 'customer' ? 'customer' : 'factory';
    const factory = String(req.query.factory || 'ALL').toUpperCase();
    const material = MATERIALS.includes(req.query.material) ? req.query.material : 'both';
    const nearDueDays = Math.min(Math.max(parseInt(req.query.nearDueDays, 10) || 30, 0), 365);

    if (!YMD_RE.test(dateFrom || '') || !YMD_RE.test(dateTo || '')) {
      return res.status(400).json({ ok: false, error: 'dateFrom and dateTo are required (YYYY-MM-DD)' });
    }
    if (dateFrom > dateTo) return res.status(400).json({ ok: false, error: 'dateFrom must be on or before dateTo' });
    if ((new Date(dateTo) - new Date(dateFrom)) / 86400000 > MAX_RANGE_DAYS) {
      return res.status(400).json({ ok: false, error: `Date range is limited to ${MAX_RANGE_DAYS} days` });
    }
    if (!(factory in FACTORY_FILTERS)) return res.status(400).json({ ok: false, error: 'factory must be ALL, FBE or CLL' });

    const pool = await getPool();
    const today = localToday();
    const dateCol = DATE_COLUMNS[dateBasis];

    // ── 1) Order lines shown on the page: not closed, and either due in range, or overdue before the
    //       range and not finished on an order with an FD recipe (always shown, decided 2026-12-08;
    //       the service drops such a line when the line itself has no recipe) ──
    const displaySql = `
      SELECT ${ORDER_LINE_COLUMNS},
        CASE WHEN ${dateCol} >= @dateFrom AND ${dateCol} < @dateToNext THEN 1 ELSE 0 END AS InSelectedRange
      FROM OrdHD h WITH (NOLOCK)
      INNER JOIN OrdDT d WITH (NOLOCK) ON d.OrdNo = h.OrdNo
      WHERE ISNULL(h.CloseStatus, '') <> 'Y'
        AND (
          (${dateCol} >= @dateFrom AND ${dateCol} < @dateToNext)
          OR (${dateCol} < @dateFrom AND ${dateCol} < @today
              AND ISNULL(d.FinishQty, 0) < ISNULL(d.ItemQty, 0)
              AND h.OrdNo IN (SELECT f.OrdNo FROM ${INV}FDOrdStockDT f WITH (NOLOCK)))
        )
        AND LEFT(h.OrdNo, 3) NOT IN ${EXCLUDED_PREFIXES}
        ${FACTORY_FILTERS[factory]}
      ORDER BY h.OrdNo, d.OrdLineNo`;

    // ── 2) Every open order line that has FD or PK need (all dates, all factories): stock is shared ──
    const demandSql = `
      SELECT ${ORDER_LINE_COLUMNS}
      FROM OrdHD h WITH (NOLOCK)
      INNER JOIN OrdDT d WITH (NOLOCK) ON d.OrdNo = h.OrdNo
      WHERE ISNULL(h.CloseStatus, '') <> 'Y'
        AND h.OrdNo IN (
          SELECT f.OrdNo FROM ${INV}FDOrdStockDT f WITH (NOLOCK)
          UNION
          SELECT r.OrdNo FROM ${INV}PKReqStockDT r WITH (NOLOCK) WHERE ISNULL(r.OrdNo, '') <> ''
        )
      ORDER BY h.OrdNo, d.OrdLineNo`;

    // ── 3) Findings need per order line (FD) ──
    const fdNeedSql = `
      SELECT RTRIM(f.OrdNo) AS OrdNo, f.OrdLineNo, RTRIM(f.FidCode) AS FidCode, RTRIM(f.FidDesc) AS FidDesc,
        ISNULL(f.FindingQty, 0) AS FindingQty, ISNULL(f.IssQty, 0) AS IssQty, RTRIM(ISNULL(f.IssStatus, '')) AS IssStatus,
        fh.FidDueDate
      FROM ${INV}FDOrdStockDT f WITH (NOLOCK)
      INNER JOIN ${INV}FDOrdStockHD fh WITH (NOLOCK) ON fh.FDOrdStockID = f.FDOrdStockID
      WHERE ISNULL(f.FidCode, '') <> ''`;

    // ── 4) Packaging need per order (PK); OrdLineNo is usually empty ──
    const pkNeedSql = `
      SELECT RTRIM(r.OrdNo) AS OrdNo, r.OrdLineNo, RTRIM(r.ItemNo) AS ItemNo, RTRIM(r.GoodCode) AS GoodCode,
        RTRIM(r.GoodDesc) AS GoodDesc, ISNULL(r.GoodQty, 0) AS GoodQty
      FROM ${INV}PKReqStockDT r WITH (NOLOCK)
      WHERE ISNULL(r.OrdNo, '') <> '' AND ISNULL(r.GoodCode, '') <> ''`;

    // ── 5) Findings stock balance (ledger includes the 2026-11-01 opening balance rows) ──
    const fdBalanceSql = `
      SELECT RTRIM(l.FidCode) AS FidCode, MAX(RTRIM(l.FidDesc)) AS FidDesc, MAX(RTRIM(l.StockUnit)) AS StockUnit,
        SUM(ISNULL(l.Qty, 0)) AS Balance,
        SUM(CASE WHEN l.MoveType = 'IN' THEN ISNULL(l.Qty, 0) ELSE 0 END) AS InQty,
        SUM(CASE WHEN l.MoveType = 'OUT' THEN -ISNULL(l.Qty, 0) ELSE 0 END) AS OutQty
      FROM ${INV}vwFDStockLedger l WITH (NOLOCK)
      WHERE ISNULL(l.FidCode, '') <> ''
      GROUP BY RTRIM(l.FidCode)`;

    // ── 6) Findings on open purchase orders (not fully received) ──
    const fdIncomingSql = `
      SELECT RTRIM(p.FidCode) AS FidCode, p.FDPurID, p.ListNo, RTRIM(p.RefFDRNo) AS RefDocNo,
        ISNULL(p.POQty, 0) AS POQty, ISNULL(p.RecQty, 0) AS RecQty,
        RTRIM(ISNULL(p.POUnit, '')) AS POUnit, RTRIM(ISNULL(p.FidUnit, '')) AS FidUnit,
        p.FidDueDate, p.DocuDate, RTRIM(p.VendorCode) AS VendorCode, v.LeadDays,
        t.EstArrivalCLLDate, t.ETA
      FROM ${INV}FDPurStockDT p WITH (NOLOCK)
      LEFT JOIN ${INV}FDVendorLeadTime v WITH (NOLOCK) ON v.VendorCode = p.VendorCode
      OUTER APPLY (
        SELECT TOP 1 pt.EstArrivalCLLDate, pt.ETA
        FROM ${INV}FDPendingTrack pt WITH (NOLOCK)
        WHERE pt.FDPurID = p.FDPurID AND pt.ListNo = p.ListNo AND ISNULL(pt.IsDone, 0) = 0
        ORDER BY pt.UpdatedAt DESC, pt.TrackID DESC
      ) t
      WHERE RTRIM(ISNULL(p.RecStatus, 'N')) IN ('N', 'P')
        AND ISNULL(p.POQty, 0) > ISNULL(p.RecQty, 0)
        AND ISNULL(p.FidCode, '') <> ''`;

    // ── 7) Packaging stock balance = received - issued (no balance table for PK) ──
    const pkBalanceSql = `
      SELECT x.GoodCode, MAX(x.GoodDesc) AS GoodDesc, SUM(x.InQty) AS InQty, SUM(x.OutQty) AS OutQty
      FROM (
        SELECT RTRIM(i.GoodCode) AS GoodCode, RTRIM(i.GoodDesc) AS GoodDesc, ISNULL(i.GoodQty, 0) AS InQty, 0 AS OutQty
        FROM ${INV}PKInStockDT i WITH (NOLOCK)
        UNION ALL
        SELECT RTRIM(o.GoodCode), RTRIM(o.GoodDesc), 0, ISNULL(o.GoodQty, 0)
        FROM ${INV}PKOutStockDT o WITH (NOLOCK)
      ) x
      WHERE ISNULL(x.GoodCode, '') <> ''
      GROUP BY x.GoodCode`;

    // ── 8) Purchase order lines of labels (PKT) tied to an order, with arrival from the tracking table ──
    // Labels are bought per order and have almost no stock movement, so they are decided by their own PO (docs section 11).
    const pkLabelPoSql = `
      SELECT RTRIM(d.OrdNo) AS OrdNo, RTRIM(d.GoodCode) AS GoodCode, RTRIM(h.DocuNo) AS DocuNo, d.ListNo,
        RTRIM(h.DocuStatus) AS DocuStatus, h.DeliDate, t.ETA, t.EstArrivalCLLDate, t.ArrivalCLLDate, t.IsDone
      FROM ${INV}PKPurStockDT d WITH (NOLOCK)
      INNER JOIN ${INV}PKPurStockHD h WITH (NOLOCK) ON h.PurStockID = d.PurStockID
      OUTER APPLY (
        SELECT TOP 1 pt.ETA, pt.EstArrivalCLLDate, pt.ArrivalCLLDate, pt.IsDone
        FROM ${INV}PKPendingTrack pt WITH (NOLOCK)
        WHERE RTRIM(pt.DocNo) = RTRIM(h.DocuNo) AND pt.ListNo = d.ListNo
        ORDER BY pt.UpdatedAt DESC, pt.PendingID DESC
      ) t
      WHERE ISNULL(d.OrdNo, '') <> '' AND d.GoodCode LIKE 'PKT%'`;

    // ── 9) The customer's own item code per item and ship-to (CostDB product master) ──
    // Customer names are never shown on this page (user rule): only the customer code and its group
    const custItemSql = `
      SELECT RTRIM(m.Item_no) AS ItemNo, RTRIM(m.Ship_to) AS ShipTo, RTRIM(m.Cust_Code) AS CustCode, RTRIM(m.CustItem) AS CustItem
      FROM CostDB.dbo.MasterFileProduct m WITH (NOLOCK)
      WHERE ISNULL(RTRIM(m.CustItem), '') <> ''`;

    const plain = () => pool.request();
    // Date-only ISO strings parse as UTC midnight; mssql sends UTC components (useUTC), so the DB sees the same calendar day.
    const ranged = () => pool.request()
      .input('dateFrom', sql.DateTime, new Date(dateFrom))
      .input('dateToNext', sql.DateTime, new Date(addDays(dateTo, 1)))
      .input('today', sql.DateTime, new Date(today));

    const [displayRes, demandRes, fdNeedRes, pkNeedRes, fdBalRes, fdIncRes, pkBalRes, pkLabelRes, custItemRes] = await Promise.all([

      queryWithDeadlockRetry(ranged, displaySql, 'material-forecast display lines'),
      queryWithDeadlockRetry(plain, demandSql, 'material-forecast demand lines'),
      queryWithDeadlockRetry(plain, fdNeedSql, 'material-forecast FD need'),
      queryWithDeadlockRetry(plain, pkNeedSql, 'material-forecast PK need'),
      queryWithDeadlockRetry(plain, fdBalanceSql, 'material-forecast FD balance'),
      queryWithDeadlockRetry(plain, fdIncomingSql, 'material-forecast FD incoming'),
      queryWithDeadlockRetry(plain, pkBalanceSql, 'material-forecast PK balance'),
      queryWithDeadlockRetry(plain, pkLabelPoSql, 'material-forecast PK label POs'),
      queryWithDeadlockRetry(plain, custItemSql, 'material-forecast customer items'),
    ]);

    // Customer item: exact match on item + ship-to; otherwise the item's code at the same customer when every ship-to agrees
    const custItemExact = new Map();
    const custItemByCust = new Map();
    for (const r of custItemRes.recordset) {
      const ek = `${r.ItemNo}|${r.ShipTo}`;
      if (!custItemExact.has(ek)) custItemExact.set(ek, new Set());
      custItemExact.get(ek).add(r.CustItem);
      const ck = `${r.ItemNo}|${r.CustCode}`;
      if (!custItemByCust.has(ck)) custItemByCust.set(ck, new Set());
      custItemByCust.get(ck).add(r.CustItem);
    }
    const lookupCustItem = (itemNo, shipTo, custCode) => {
      const exact = custItemExact.get(`${itemNo}|${shipTo}`);
      if (exact) return { custItem: [...exact].sort().join(', '), custItemExact: true };
      const byCust = custItemByCust.get(`${itemNo}|${custCode}`);
      if (byCust && byCust.size === 1) return { custItem: [...byCust][0], custItemExact: false };
      return { custItem: null, custItemExact: false };
    };

    // ── Normalize rows ──
    const toLine = (r, inRange) => ({
      ordNo: trim(r.OrdNo), ordLineNo: num(r.OrdLineNo), itemNo: trim(r.ItemNo),
      custCode: trim(r.CustCode), proFac: trim(r.ProFac),
      shipTo: trim(r.ShipTo),
      ...lookupCustItem(trim(r.ItemNo), trim(r.ShipTo), trim(r.CustCode)),
      itemQty: num(r.ItemQty), finishQty: num(r.FinishQty),
      factoryDue: ymdOf(r.DueDate), custDue: ymdOf(r.CustDueDate), inRange,
      overdueExtra: inRange && num(r.InSelectedRange) === 0, // overdue line shown from before the chosen range
    });
    // Display rows first so a line in range is marked inRange (the service keeps the first copy of a key).
    const lines = [
      ...displayRes.recordset.map(r => toLine(r, true)),
      ...demandRes.recordset.map(r => toLine(r, false)),
    ];

    const fdIncoming = fdIncRes.recordset.map(r => {
      let eta = parseLooseDate(r.EstArrivalCLLDate);
      let etaSource = eta ? 'tracking' : null;
      if (!eta) { eta = parseLooseDate(r.ETA); if (eta) etaSource = 'tracking'; }
      if (!eta && ymdOf(r.FidDueDate)) { eta = ymdOf(r.FidDueDate); etaSource = 'dueDate'; }
      if (!eta && ymdOf(r.DocuDate)) { eta = addDays(ymdOf(r.DocuDate), num(r.LeadDays) || DEFAULT_LEAD_DAYS); etaSource = 'leadTime'; }
      // POs bought in pairs (POUnit PR) for a part stocked in pieces (FidUnit PC): 1 pair = 2 pieces.
      // Checked 2026-12-02: ReqQty and the received ledger quantity are exactly 2 x POQty on those lines.
      const unitFactor = r.POUnit === 'PR' && r.FidUnit === 'PC' ? 2 : 1;
      return {
        code: trim(r.FidCode), openQty: (num(r.POQty) - num(r.RecQty)) * unitFactor, eta, etaSource,
        docNo: `${trim(r.RefDocNo)}#${r.FDPurID}-${r.ListNo}`, vendorCode: trim(r.VendorCode),
      };
    });

    // One row per order and label code (a PO line may name several orders separated by white space).
    // Arrived: tracking has an arrival date or is marked done, or the PO document is closed (Y).
    const pkLabelPos = [];
    for (const r of pkLabelRes.recordset) {
      const { arrived: trackArrived, date: arrivedDate } = arrivalOf(r);
      const arrived = trackArrived || trim(r.DocuStatus).toUpperCase() === 'Y';
      const eta = trackingDate(r.EstArrivalCLLDate) || trackingDate(r.ETA) || ymdOf(r.DeliDate);
      for (const ordNo of trim(r.OrdNo).split(/\s+/).filter(Boolean)) {
        pkLabelPos.push({ ordNo, code: trim(r.GoodCode), docNo: trim(r.DocuNo), listNo: num(r.ListNo), arrived, arrivedDate, eta });
      }
    }

    const result = buildMaterialForecast({
      lines,
      fdRows: fdNeedRes.recordset.map(r => ({
        ordNo: trim(r.OrdNo), ordLineNo: num(r.OrdLineNo), code: trim(r.FidCode), desc: trim(r.FidDesc),
        findingQty: num(r.FindingQty), issQty: num(r.IssQty), issStatus: trim(r.IssStatus), fidDueDate: ymdOf(r.FidDueDate),
      })),
      pkRows: pkNeedRes.recordset.map(r => ({
        ordNo: trim(r.OrdNo), ordLineNo: r.OrdLineNo == null ? null : num(r.OrdLineNo), itemNo: trim(r.ItemNo),
        code: trim(r.GoodCode), desc: trim(r.GoodDesc), goodQty: num(r.GoodQty),
      })),
      fdBalances: fdBalRes.recordset.map(r => ({
        code: trim(r.FidCode), desc: trim(r.FidDesc), unit: trim(r.StockUnit),
        balance: num(r.Balance), inQty: num(r.InQty), outQty: num(r.OutQty),
      })),
      fdIncoming,
      pkLabelPos,
      pkBalances: pkBalRes.recordset.map(r => ({
        code: trim(r.GoodCode), desc: trim(r.GoodDesc),
        balance: num(r.InQty) - num(r.OutQty), inQty: num(r.InQty), outQty: num(r.OutQty),
      })),
    }, { today, nearDueDays, dateBasis, material });

    console.log(`[MATERIAL FORECAST] ${dateFrom}..${dateTo} basis=${dateBasis} factory=${factory} material=${material} → ${result.lines.length} lines in ${Date.now() - t0} ms`);

    res.json({
      ok: true,
      data: {
        asOf: new Date().toISOString(),
        today,
        params: { dateFrom, dateTo, dateBasis, factory, material, nearDueDays },
        notes: {
          packagingApproximate: true, // PK issues are not linked to orders; see docs/modules/material-forecast.md §11
          packagingIncomingIgnored: true,
        },
        ...result,
      },
    });
  } catch (err) {
    if (isDeadlockError(err)) {
      console.error('❌ [MATERIAL FORECAST] deadlock after retries');
      return res.status(503).json({ ok: false, error: DB_BUSY_MESSAGE });
    }
    console.error('❌ [MATERIAL FORECAST]', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// ── Standard packaging list of one order line (reference only: the list has no quantity, docs section 21) ──
// Called when a line drawer opens, so the main readiness read stays as light as before.
router.get('/standard', async (req, res) => {
  try {
    const itemNo = trim(req.query.itemNo);
    const shipTo = trim(req.query.shipTo);
    if (!itemNo || itemNo.length > 40 || shipTo.length > 40) {
      return res.status(400).json({ ok: false, error: 'itemNo is required' });
    }
    const pool = await getPool();
    const std = await loadStandard(pool, [{ itemNo, shipTo }]);
    const entry = std.get(`${itemNo}|${shipTo}`) || null;
    res.json({ ok: true, data: { itemNo, shipTo, found: Boolean(entry), itemCust: entry ? entry.itemCust : '', slots: entry ? entry.slots : [] } });
  } catch (err) {
    if (isDeadlockError(err)) {
      console.error('❌ [MATERIAL STANDARD] deadlock after retries');
      return res.status(503).json({ ok: false, error: DB_BUSY_MESSAGE });
    }
    console.error('❌ [MATERIAL STANDARD]', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// ── Packaging stock against the minimum of the packaging master, with open purchase lines (docs section 22) ──
router.get('/packaging-stock', async (req, res) => {
  const t0 = Date.now();
  try {
    const pool = await getPool();
    const data = await loadPackagingStock(pool, localToday());
    console.log(`[MATERIAL PK STOCK] ${data.rows.length} codes with a minimum (low ${data.counts.low}, negative ${data.counts.negative}, no record ${data.counts.noRecord}) in ${Date.now() - t0} ms`);
    res.json({ ok: true, data });
  } catch (err) {
    if (isDeadlockError(err)) {
      console.error('❌ [MATERIAL PK STOCK] deadlock after retries');
      return res.status(503).json({ ok: false, error: DB_BUSY_MESSAGE });
    }
    console.error('❌ [MATERIAL PK STOCK]', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// ── Open order lines whose standard packaging list holds one code (reference only, docs section 22) ──
router.get('/packaging-stock/orders', async (req, res) => {
  try {
    const code = trim(req.query.code);
    if (!code || code.length > 40) return res.status(400).json({ ok: false, error: 'code is required' });
    const pool = await getPool();
    const data = await loadPackagingOrders(pool, code, localToday());
    res.json({ ok: true, data });
  } catch (err) {
    if (isDeadlockError(err)) {
      console.error('❌ [MATERIAL PK ORDERS] deadlock after retries');
      return res.status(503).json({ ok: false, error: DB_BUSY_MESSAGE });
    }
    console.error('❌ [MATERIAL PK ORDERS]', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

module.exports = router;
