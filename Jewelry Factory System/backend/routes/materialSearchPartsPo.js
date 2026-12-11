/**
 * Route:        GET /api/material-search/part     (?code=    one findings (FD) or packaging (PK) part)
 *               GET /api/material-search/po       (?docuNo=  one purchase order, FD or PK)
 *               Also exports searchParts() and searchPos() for the search box in routes/materialSearch.js.
 * Page/Menu:    Search (menu id `material-search`, Production group) — admin only
 * Description:  "Where is this part, who needs it, what is on order and at what price?" and "What is on this PO?".
 * Data boundary: 100% READ-ONLY. SELECT ... WITH (NOLOCK) only. Live data, no cache.
 *               dbInventory (FD findings, PK packaging) + dbGeneration (orders) + CostDB (names, Item_Package).
 *               Prices are shown as written on each PO line, with that line's own currency; nothing is converted or
 *               added across currencies. A PK purchase order records no currency (checked 2026-12-10); they are all baht (user), so it is shown as THB.
 * Design:       docs/modules/material-forecast.md section 18
 */

const express = require('express');
const router = express.Router();
const { getPool, sql } = require('../db');
const { queryWithDeadlockRetry } = require('../utils/deadlockRetry');
const { trackingDate, arrivalOf } = require('../utils/pkTracking');
const {
  INV, COST, SEARCH_LIMIT,
  trim, num, ymdOf, round2, likePrefix, cleanCode, fail, loadPackagingNames, normCurrency, PK_DEFAULT_CURRENCY,
} = require('../services/materialSearchShared');

const LIST_CAP = 300; // need rows read for one part
const PO_CAP = 100;   // purchase lines read for one part (newest first)
const ITEM_CAP = 50;  // items listed as users of one part

/** Date or "2026-12-10..." text to YYYY-MM-DD; anything else is null (tracking dates are free text in places) */
function looseYmd(v) {
  if (v instanceof Date) return ymdOf(v);
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(trim(v));
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

/** Earliest factory due first; ties by order and line (same order the readiness page allocates stock) */
const byDue = (a, b) => {
  if (a.factoryDue !== b.factoryDue) {
    if (!a.factoryDue) return 1;
    if (!b.factoryDue) return -1;
    return a.factoryDue < b.factoryDue ? -1 : 1;
  }
  return a.ordNo.localeCompare(b.ordNo) || a.ordLineNo - b.ordLineNo;
};

const isPackagingCode = (code) => /^PK/i.test(code);

const PO_STATUS = { N: 'Open', P: 'Partly received', Y: 'Closed' };
const poStatus = (s) => PO_STATUS[trim(s).toUpperCase()] || (trim(s) || '—');
/** A PO is still open when its document status is not Y (closed) */
const isOpenStatus = (s) => trim(s).toUpperCase() !== 'Y';

// ── Search box helpers ──

/** Parts (findings and packaging) whose code starts with the text */
async function searchParts(pool, q) {
  const withPattern = () => pool.request().input('p', sql.VarChar(100), likePrefix(q));
  const top = SEARCH_LIMIT + 1;
  const [ledger, fitting, pk] = await Promise.all([
    queryWithDeadlockRetry(withPattern, `
      SELECT TOP (${top}) RTRIM(l.FidCode) AS Code, MAX(RTRIM(l.FidDesc)) AS Descr
      FROM ${INV}vwFDStockLedger l WITH (NOLOCK)
      WHERE l.FidCode LIKE @p
      GROUP BY RTRIM(l.FidCode)
      ORDER BY RTRIM(l.FidCode)`, 'material-search parts ledger'),
    queryWithDeadlockRetry(withPattern, `
      SELECT TOP (${top}) RTRIM(c.FitNum) AS Code, RTRIM(c.Remark) AS Descr
      FROM ${COST}Fitting_Code c WITH (NOLOCK)
      WHERE c.FitNum LIKE @p
      ORDER BY c.FitNum`, 'material-search parts fittings'),
    queryWithDeadlockRetry(withPattern, `
      SELECT TOP (${top}) x.Code, MAX(x.Descr) AS Descr
      FROM (
        SELECT RTRIM(GoodCode) AS Code, RTRIM(GoodDesc) AS Descr FROM ${INV}PKInStockDT WITH (NOLOCK) WHERE GoodCode LIKE @p
        UNION ALL
        SELECT RTRIM(GoodCode), RTRIM(GoodDesc) FROM ${INV}PKPurStockDT WITH (NOLOCK) WHERE GoodCode LIKE @p
        UNION ALL
        SELECT RTRIM(PackCode), RTRIM(Type) FROM ${COST}Packaging_MasterFile WITH (NOLOCK) WHERE PackCode LIKE @p
      ) x
      WHERE ISNULL(x.Code, '') <> ''
      GROUP BY x.Code
      ORDER BY x.Code`, 'material-search parts packaging'),
  ]);
  const map = new Map();
  const add = (rows, kind) => {
    for (const r of rows) {
      const code = trim(r.Code);
      if (!code) continue;
      const cur = map.get(code);
      if (!cur) map.set(code, { code, kind, desc: trim(r.Descr) });
      else if (!cur.desc) cur.desc = trim(r.Descr);
    }
  };
  add(ledger.recordset, 'finding');
  add(fitting.recordset, 'finding');
  add(pk.recordset, 'packaging');
  const all = [...map.values()].sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
  return { rows: all.slice(0, SEARCH_LIMIT), more: all.length > SEARCH_LIMIT };
}

/** Purchase orders (FD and PK) whose number starts with the text */
async function searchPos(pool, q) {
  const withPattern = () => pool.request().input('p', sql.VarChar(100), likePrefix(q));
  const top = SEARCH_LIMIT + 1;
  const [fd, pk] = await Promise.all([
    queryWithDeadlockRetry(withPattern, `
      SELECT TOP (${top}) RTRIM(h.DocuNo) AS DocuNo, h.DocuDate, RTRIM(h.VendorName) AS Party, RTRIM(h.DocuStatus) AS St
      FROM ${INV}FDPurStockHD h WITH (NOLOCK)
      WHERE h.DocuNo LIKE @p
      ORDER BY h.DocuDate DESC, h.DocuNo DESC`, 'material-search po fd'),
    queryWithDeadlockRetry(withPattern, `
      SELECT TOP (${top}) RTRIM(h.DocuNo) AS DocuNo, h.DocuDate, RTRIM(h.PurSup) AS Party, RTRIM(h.DocuStatus) AS St
      FROM ${INV}PKPurStockHD h WITH (NOLOCK)
      WHERE h.DocuNo LIKE @p
      ORDER BY h.DocuDate DESC, h.DocuNo DESC`, 'material-search po pk'),
  ]);
  const toHit = (system) => (r) => ({ docuNo: r.DocuNo, system, party: r.Party || '', date: ymdOf(r.DocuDate), status: poStatus(r.St) });
  const all = [...fd.recordset.map(toHit('FD')), ...pk.recordset.map(toHit('PK'))]
    .sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.docuNo.localeCompare(a.docuNo));
  return { rows: all.slice(0, SEARCH_LIMIT), more: all.length > SEARCH_LIMIT };
}

// ── One part ──
router.get('/part', async (req, res) => {
  const t0 = Date.now();
  try {
    const code = cleanCode(req.query.code, 1);
    if (!code) return res.status(400).json({ ok: false, error: 'code is required' });
    const pool = await getPool();
    const withCode = () => pool.request().input('code', sql.VarChar(40), code);
    const packaging = isPackagingCode(code);

    let data;
    if (!packaging) {
      // ── Findings (FD) ──
      const [fitRes, stockRes, needRes, headRes, poRes, itemRes] = await Promise.all([
        queryWithDeadlockRetry(withCode, `
          SELECT TOP 1 RTRIM(c.Remark) AS Descr, RTRIM(c.Unit) AS Unit
          FROM ${COST}Fitting_Code c WITH (NOLOCK) WHERE c.FitNum = @code`, 'material-search part fitting'),
        queryWithDeadlockRetry(withCode, `
          SELECT SUM(ISNULL(l.Qty, 0)) AS Balance,
            SUM(CASE WHEN l.MoveType = 'IN' THEN ISNULL(l.Qty, 0) ELSE 0 END) AS InQty,
            SUM(CASE WHEN l.MoveType = 'OUT' THEN -ISNULL(l.Qty, 0) ELSE 0 END) AS OutQty,
            COUNT(*) AS Movements, MAX(RTRIM(l.FidDesc)) AS Descr, MAX(RTRIM(l.StockUnit)) AS Unit
          FROM ${INV}vwFDStockLedger l WITH (NOLOCK) WHERE l.FidCode = @code`, 'material-search part stock'),
        queryWithDeadlockRetry(withCode, `
          SELECT RTRIM(f.OrdNo) AS OrdNo, f.OrdLineNo, RTRIM(o.ItemNo) AS ItemNo, ISNULL(o.ItemQty, 0) AS ItemQty, ISNULL(o.FinishQty, 0) AS FinishQty,
            ISNULL(f.FindingQty, 0) AS Need, ISNULL(f.IssQty, 0) AS Issued, RTRIM(ISNULL(f.IssStatus, '')) AS IssStatus
          FROM ${INV}FDOrdStockDT f WITH (NOLOCK)
          INNER JOIN OrdDT o WITH (NOLOCK) ON o.OrdNo = f.OrdNo AND o.OrdLineNo = f.OrdLineNo
          WHERE f.FidCode = @code`, 'material-search part needs'),
        queryWithDeadlockRetry(withCode, `
          SELECT RTRIM(h.OrdNo) AS OrdNo, RTRIM(h.CustCode) AS CustCode, h.DueDate, h.CustDueDate, RTRIM(ISNULL(h.CloseStatus, '')) AS CloseStatus
          FROM OrdHD h WITH (NOLOCK)
          WHERE h.OrdNo IN (SELECT f.OrdNo FROM ${INV}FDOrdStockDT f WITH (NOLOCK) WHERE f.FidCode = @code)`, 'material-search part order headers'),
        queryWithDeadlockRetry(withCode, `
          SELECT TOP (${PO_CAP}) RTRIM(h.DocuNo) AS DocuNo, p.ListNo, h.DocuDate,
            RTRIM(ISNULL(NULLIF(RTRIM(p.VendorName), ''), h.VendorName)) AS Vendor,
            ISNULL(p.POQty, 0) AS POQty, ISNULL(p.RecQty, 0) AS RecQty, RTRIM(p.POUnit) AS POUnit,
            p.PricePerUnit, RTRIM(p.PriceUnit) AS PriceUnit, RTRIM(p.CurrCode) AS CurrCode, p.TotalAmount,
            p.FidDueDate, RTRIM(ISNULL(p.RecStatus, 'N')) AS RecStatus, t.EstArrivalCLLDate, t.ETA
          FROM ${INV}FDPurStockDT p WITH (NOLOCK)
          INNER JOIN ${INV}FDPurStockHD h WITH (NOLOCK) ON h.FDPurID = p.FDPurID
          OUTER APPLY (
            SELECT TOP 1 pt.EstArrivalCLLDate, pt.ETA
            FROM ${INV}FDPendingTrack pt WITH (NOLOCK)
            WHERE pt.FDPurID = p.FDPurID AND pt.ListNo = p.ListNo AND ISNULL(pt.IsDone, 0) = 0
            ORDER BY pt.UpdatedAt DESC, pt.TrackID DESC
          ) t
          WHERE p.FidCode = @code
          ORDER BY h.DocuDate DESC, h.DocuNo DESC, p.ListNo`, 'material-search part pos'),
        queryWithDeadlockRetry(withCode, `
          SELECT TOP (${ITEM_CAP + 1}) RTRIM(o.ItemNo) AS ItemNo, COUNT(DISTINCT f.OrdNo) AS Orders,
            SUM(ISNULL(f.FindingQty, 0)) AS FindingQty, SUM(ISNULL(o.ItemQty, 0)) AS ItemQty
          FROM ${INV}FDOrdStockDT f WITH (NOLOCK)
          INNER JOIN OrdDT o WITH (NOLOCK) ON o.OrdNo = f.OrdNo AND o.OrdLineNo = f.OrdLineNo
          WHERE f.FidCode = @code
          GROUP BY RTRIM(o.ItemNo)
          ORDER BY COUNT(DISTINCT f.OrdNo) DESC, RTRIM(o.ItemNo)`, 'material-search part items'),
      ]);

      const fit = fitRes.recordset[0] || {};
      const st = stockRes.recordset[0] || {};
      const movements = num(st.Movements);
      const balance = num(st.Balance);
      // Open need: the order is not closed, the line is not finished, and the findings are not issued yet
      const heads = new Map();
      for (const h of headRes.recordset) if (!heads.has(h.OrdNo)) heads.set(h.OrdNo, h);
      const allNeeds = needRes.recordset
        .filter(r => {
          const h = heads.get(r.OrdNo);
          return h && h.CloseStatus !== 'Y' && num(r.FinishQty) < num(r.ItemQty) && r.IssStatus.toUpperCase() !== 'Y';
        })
        .map(r => {
          const h = heads.get(r.OrdNo);
          return {
            ordNo: r.OrdNo, ordLineNo: num(r.OrdLineNo), itemNo: r.ItemNo, custCode: h.CustCode,
            factoryDue: ymdOf(h.DueDate), custDue: ymdOf(h.CustDueDate), need: num(r.Need), issued: num(r.Issued),
            open: Math.max(0, num(r.Need) - num(r.Issued)),
          };
        })
        .sort(byDue);
      const needs = allNeeds.slice(0, LIST_CAP);
      const pos = poRes.recordset.map(r => ({
        docuNo: r.DocuNo, listNo: num(r.ListNo), orderDate: ymdOf(r.DocuDate), vendor: r.Vendor || '',
        qty: num(r.POQty), received: num(r.RecQty), unit: r.POUnit || '',
        price: r.PricePerUnit == null ? null : num(r.PricePerUnit), priceUnit: r.PriceUnit || '', currency: normCurrency(r.CurrCode),
        amount: r.TotalAmount == null ? null : num(r.TotalAmount),
        dueDate: ymdOf(r.FidDueDate), eta: looseYmd(r.EstArrivalCLLDate) || looseYmd(r.ETA),
        open: ['N', 'P'].includes(trim(r.RecStatus).toUpperCase()) && num(r.POQty) > num(r.RecQty),
      }));
      data = {
        code, kind: 'finding', found: Boolean(fit.Descr || movements || needs.length || pos.length || itemRes.recordset.length),
        desc: trim(fit.Descr) || trim(st.Descr), unit: trim(st.Unit) || trim(fit.Unit),
        stock: {
          balance, inQty: num(st.InQty), outQty: num(st.OutQty), movements,
          note: movements === 0 ? 'No stock movement is recorded for this part.'
            : balance < 0 ? 'The balance is negative: an opening balance may be missing, so the figure is not verified.' : null,
        },
        needs, needsTruncated: allNeeds.length > LIST_CAP,
        pos,
        items: itemRes.recordset.slice(0, ITEM_CAP).map(r => ({
          itemNo: r.ItemNo, orders: num(r.Orders), perPiece: num(r.ItemQty) > 0 ? num(r.FindingQty) / num(r.ItemQty) : null,
        })),
        itemsMore: itemRes.recordset.length > ITEM_CAP,
      };
    } else {
      // ── Packaging (PK) ──
      const [stockRes, needRes, headRes, lineRes, poRes, trackRes, stdRes, ordItemRes, masterRes, names] = await Promise.all([
        queryWithDeadlockRetry(withCode, `
          SELECT (SELECT SUM(ISNULL(GoodQty, 0)) FROM ${INV}PKInStockDT WITH (NOLOCK) WHERE GoodCode = @code) AS InQty,
                 (SELECT SUM(ISNULL(GoodQty, 0)) FROM ${INV}PKOutStockDT WITH (NOLOCK) WHERE GoodCode = @code) AS OutQty,
                 (SELECT COUNT(*) FROM ${INV}PKInStockDT WITH (NOLOCK) WHERE GoodCode = @code)
                 + (SELECT COUNT(*) FROM ${INV}PKOutStockDT WITH (NOLOCK) WHERE GoodCode = @code) AS Movements,
                 (SELECT TOP 1 RTRIM(GoodUnit) FROM ${INV}PKPurStockDT WITH (NOLOCK) WHERE GoodCode = @code AND ISNULL(GoodUnit, '') <> '') AS Unit`, 'material-search part pk stock'),
        queryWithDeadlockRetry(withCode, `
          SELECT RTRIM(r.OrdNo) AS OrdNo, r.OrdLineNo, RTRIM(r.ItemNo) AS ItemNo, ISNULL(r.GoodQty, 0) AS Need
          FROM ${INV}PKReqStockDT r WITH (NOLOCK)
          WHERE r.GoodCode = @code AND ISNULL(r.OrdNo, '') <> ''`, 'material-search part pk needs'),
        queryWithDeadlockRetry(withCode, `
          SELECT RTRIM(h.OrdNo) AS OrdNo, RTRIM(h.CustCode) AS CustCode, h.DueDate, h.CustDueDate, RTRIM(ISNULL(h.CloseStatus, '')) AS CloseStatus
          FROM OrdHD h WITH (NOLOCK)
          WHERE h.OrdNo IN (SELECT r.OrdNo FROM ${INV}PKReqStockDT r WITH (NOLOCK) WHERE r.GoodCode = @code AND ISNULL(r.OrdNo, '') <> '')`, 'material-search part pk order headers'),
        queryWithDeadlockRetry(withCode, `
          SELECT RTRIM(o.OrdNo) AS OrdNo, ISNULL(o.ItemQty, 0) AS ItemQty, ISNULL(o.FinishQty, 0) AS FinishQty
          FROM OrdDT o WITH (NOLOCK)
          WHERE o.OrdNo IN (SELECT r.OrdNo FROM ${INV}PKReqStockDT r WITH (NOLOCK) WHERE r.GoodCode = @code AND ISNULL(r.OrdNo, '') <> '')`, 'material-search part pk order lines'),
        queryWithDeadlockRetry(withCode, `
          SELECT TOP (${PO_CAP}) RTRIM(h.DocuNo) AS DocuNo, d.ListNo, h.DocuDate, h.DeliDate, h.SuppShipDate,
            RTRIM(h.PurSup) AS Vendor, RTRIM(h.CurrCode) AS CurrCode, RTRIM(h.DocuStatus) AS St,
            ISNULL(d.GoodQty, 0) AS Qty, RTRIM(d.GoodUnit) AS Unit, d.GoodPrice, d.GoodAmnt, RTRIM(d.OrdNo) AS OrdNo
          FROM ${INV}PKPurStockDT d WITH (NOLOCK)
          INNER JOIN ${INV}PKPurStockHD h WITH (NOLOCK) ON h.PurStockID = d.PurStockID
          WHERE d.GoodCode = @code
          ORDER BY h.DocuDate DESC, h.DocuNo DESC, d.ListNo`, 'material-search part pk pos'),
        queryWithDeadlockRetry(withCode, `
          SELECT RTRIM(t.DocNo) AS DocNo, t.ListNo, t.ETA, t.EstArrivalCLLDate, t.ArrivalCLLDate, t.IsDone
          FROM ${INV}PKPendingTrack t WITH (NOLOCK) WHERE t.PackCode = @code`, 'material-search part pk tracking'),
        queryWithDeadlockRetry(withCode, `
          SELECT TOP (${ITEM_CAP + 1}) RTRIM(p.GoodCode) AS ItemNo, COUNT(DISTINCT p.CustMultiAddr) AS ShipTos
          FROM ${COST}Item_Package p WITH (NOLOCK)
          WHERE p.PackCode = @code
          GROUP BY RTRIM(p.GoodCode)
          ORDER BY COUNT(DISTINCT p.CustMultiAddr) DESC, RTRIM(p.GoodCode)`, 'material-search part pk standard'),
        queryWithDeadlockRetry(withCode, `
          SELECT TOP (${ITEM_CAP + 1}) RTRIM(r.ItemNo) AS ItemNo, COUNT(DISTINCT r.OrdNo) AS Orders
          FROM ${INV}PKReqStockDT r WITH (NOLOCK)
          WHERE r.GoodCode = @code AND ISNULL(r.OrdNo, '') <> ''
          GROUP BY RTRIM(r.ItemNo)
          ORDER BY COUNT(DISTINCT r.OrdNo) DESC, RTRIM(r.ItemNo)`, 'material-search part pk order items'),
        queryWithDeadlockRetry(withCode, `
          SELECT TOP 1 RTRIM(m.Type) AS Type, RTRIM(m.Packagingcode) AS Packagingcode, RTRIM(m.Customer) AS Customer
          FROM ${COST}Packaging_MasterFile m WITH (NOLOCK) WHERE m.PackCode = @code`, 'material-search part pk master'),
        loadPackagingNames(pool, [code]),
      ]);

      const st = stockRes.recordset[0] || {};
      const master = masterRes.recordset[0] || {};
      const movements = num(st.Movements);
      const balance = num(st.InQty) - num(st.OutQty);
      const trackKey = (doc, list) => `${doc}|${num(list)}`;
      const tracks = new Map();
      for (const t of trackRes.recordset) tracks.set(trackKey(t.DocNo, t.ListNo), t);
      // Cards, boxes and pouches are tracked per document and code with ListNo 0: fall back to that
      const trackOf = (doc, list) => tracks.get(trackKey(doc, list)) || tracks.get(trackKey(doc, 0));
      // Open need: the order is not closed and still has an unfinished line
      const heads = new Map();
      for (const h of headRes.recordset) if (!heads.has(h.OrdNo)) heads.set(h.OrdNo, h);
      const unfinished = new Set(lineRes.recordset.filter(l => num(l.FinishQty) < num(l.ItemQty)).map(l => l.OrdNo));
      const allNeeds = needRes.recordset
        .filter(r => {
          const h = heads.get(r.OrdNo);
          return h && h.CloseStatus !== 'Y' && unfinished.has(r.OrdNo);
        })
        .map(r => {
          const h = heads.get(r.OrdNo);
          return {
            ordNo: r.OrdNo, ordLineNo: num(r.OrdLineNo), itemNo: r.ItemNo, custCode: h.CustCode,
            factoryDue: ymdOf(h.DueDate), custDue: ymdOf(h.CustDueDate), need: num(r.Need), issued: 0, open: num(r.Need),
          };
        })
        .sort(byDue);
      const needs = allNeeds.slice(0, LIST_CAP);
      const pos = poRes.recordset.map(r => {
        const tr = trackOf(r.DocuNo, r.ListNo);
        const { arrived: trackArrived, date: arrivedDate } = arrivalOf(tr);
        return {
          docuNo: r.DocuNo, listNo: num(r.ListNo), orderDate: ymdOf(r.DocuDate), vendor: r.Vendor || '',
          qty: num(r.Qty), received: 0, unit: r.Unit || '',
          price: r.GoodPrice == null ? null : num(r.GoodPrice), priceUnit: '', currency: normCurrency(r.CurrCode) || PK_DEFAULT_CURRENCY,
          amount: r.GoodAmnt == null ? null : num(r.GoodAmnt),
          dueDate: ymdOf(r.DeliDate), eta: tr ? (trackingDate(tr.EstArrivalCLLDate) || trackingDate(tr.ETA)) : null,
          open: isOpenStatus(r.St) && !trackArrived,
          arrived: arrivedDate,
          status: poStatus(r.St),
        };
      });
      data = {
        code, kind: 'packaging',
        found: Boolean(names.get(code) || master.Type || movements || needs.length || pos.length),
        desc: trim(names.get(code)) || trim(master.Type), unit: trim(st.Unit),
        masterName: trim(master.Packagingcode), masterType: trim(master.Type),
        stock: {
          balance, inQty: num(st.InQty), outQty: num(st.OutQty), movements,
          note: movements === 0 ? 'No stock movement is recorded for this part.'
            : balance < 0 ? 'The balance is negative: the figure is not verified.' : null,
        },
        needs, needsTruncated: allNeeds.length > LIST_CAP,
        pos,
        // Items whose standard packaging list (Item Cost program) contains this code, and items with a PK need per order
        standardItems: stdRes.recordset.slice(0, ITEM_CAP).map(r => ({ itemNo: r.ItemNo, shipTos: num(r.ShipTos) })),
        standardItemsMore: stdRes.recordset.length > ITEM_CAP,
        orderItems: ordItemRes.recordset.slice(0, ITEM_CAP).map(r => ({ itemNo: r.ItemNo, orders: num(r.Orders) })),
        orderItemsMore: ordItemRes.recordset.length > ITEM_CAP,
      };
    }
    console.log(`[MATERIAL SEARCH] part=${code} (${data.kind}) → ${data.needs.length} needs, ${data.pos.length} PO lines in ${Date.now() - t0} ms`);
    res.json({ ok: true, data });
  } catch (err) {
    fail(res, 'MATERIAL SEARCH PART', err);
  }
});

// ── One purchase order (FD first, then PK) ──
router.get('/po', async (req, res) => {
  const t0 = Date.now();
  try {
    const docuNo = cleanCode(req.query.docuNo, 1);
    if (!docuNo) return res.status(400).json({ ok: false, error: 'docuNo is required' });
    const pool = await getPool();
    const withDoc = () => pool.request().input('doc', sql.VarChar(40), docuNo);

    const fdHead = await queryWithDeadlockRetry(withDoc, `
      SELECT TOP 1 h.FDPurID, RTRIM(h.DocuNo) AS DocuNo, h.DocuDate, h.FidDueDate, RTRIM(h.VendorCode) AS VendorCode,
        RTRIM(h.VendorName) AS VendorName, RTRIM(h.DocuStatus) AS St, RTRIM(h.ConfirmStatus) AS Confirm, RTRIM(h.Remark) AS Remark
      FROM ${INV}FDPurStockHD h WITH (NOLOCK) WHERE h.DocuNo = @doc`, 'material-search po fd head');

    let data;
    if (fdHead.recordset[0]) {
      const h = fdHead.recordset[0];
      const lines = await queryWithDeadlockRetry(() => pool.request().input('id', sql.Int, h.FDPurID), `
        SELECT p.ListNo, RTRIM(p.FidCode) AS Code, RTRIM(p.FidDesc) AS Descr, ISNULL(p.POQty, 0) AS POQty, ISNULL(p.RecQty, 0) AS RecQty,
          RTRIM(p.POUnit) AS POUnit, p.PricePerUnit, RTRIM(p.PriceUnit) AS PriceUnit, RTRIM(p.PriceType) AS PriceType,
          RTRIM(p.CurrCode) AS CurrCode, p.TotalAmount, RTRIM(p.OrdNo) AS OrdNo, p.FidDueDate, RTRIM(ISNULL(p.RecStatus, 'N')) AS RecStatus,
          t.EstArrivalCLLDate, t.ETA
        FROM ${INV}FDPurStockDT p WITH (NOLOCK)
        OUTER APPLY (
          SELECT TOP 1 pt.EstArrivalCLLDate, pt.ETA
          FROM ${INV}FDPendingTrack pt WITH (NOLOCK)
          WHERE pt.FDPurID = p.FDPurID AND pt.ListNo = p.ListNo AND ISNULL(pt.IsDone, 0) = 0
          ORDER BY pt.UpdatedAt DESC, pt.TrackID DESC
        ) t
        WHERE p.FDPurID = @id
        ORDER BY p.ListNo`, 'material-search po fd lines');
      data = {
        system: 'FD', docuNo: h.DocuNo, found: true,
        orderDate: ymdOf(h.DocuDate), dueDate: ymdOf(h.FidDueDate),
        party: [h.VendorCode, h.VendorName].filter(Boolean).join(' · '),
        status: poStatus(h.St), confirmed: Boolean(trim(h.Confirm)), remark: trim(h.Remark),
        lines: lines.recordset.map(r => ({
          listNo: num(r.ListNo), code: r.Code, desc: r.Descr || '', qty: num(r.POQty), received: num(r.RecQty), unit: r.POUnit || '',
          price: r.PricePerUnit == null ? null : num(r.PricePerUnit), priceUnit: r.PriceUnit || '', priceType: r.PriceType || '',
          currency: normCurrency(r.CurrCode), amount: r.TotalAmount == null ? null : num(r.TotalAmount),
          ordNo: trim(r.OrdNo).split(/\s+/).filter(Boolean).join(', '), dueDate: ymdOf(r.FidDueDate), eta: looseYmd(r.EstArrivalCLLDate) || looseYmd(r.ETA),
          open: ['N', 'P'].includes(trim(r.RecStatus).toUpperCase()) && num(r.POQty) > num(r.RecQty), arrived: null,
        })),
      };
    } else {
      const pkHead = await queryWithDeadlockRetry(withDoc, `
        SELECT TOP 1 h.PurStockID, RTRIM(h.DocuNo) AS DocuNo, h.DocuDate, h.DeliDate, h.SuppShipDate, RTRIM(h.PurSup) AS PurSup,
          RTRIM(h.ShipTo) AS ShipTo, RTRIM(h.PORef) AS PORef, RTRIM(h.CurrCode) AS CurrCode, RTRIM(h.DocuStatus) AS St, RTRIM(h.Remark) AS Remark
        FROM ${INV}PKPurStockHD h WITH (NOLOCK) WHERE h.DocuNo = @doc`, 'material-search po pk head');
      const h = pkHead.recordset[0];
      if (!h) return res.json({ ok: true, data: { system: null, docuNo, found: false } });
      const [lines, track] = await Promise.all([
        queryWithDeadlockRetry(() => pool.request().input('id', sql.Int, h.PurStockID), `
          SELECT d.ListNo, RTRIM(d.GoodCode) AS Code, RTRIM(d.GoodDesc) AS Descr, ISNULL(d.GoodQty, 0) AS Qty, RTRIM(d.GoodUnit) AS Unit,
            d.GoodPrice, d.GoodAmnt, RTRIM(d.OrdNo) AS OrdNo
          FROM ${INV}PKPurStockDT d WITH (NOLOCK) WHERE d.PurStockID = @id ORDER BY d.ListNo`, 'material-search po pk lines'),
        queryWithDeadlockRetry(withDoc, `
          SELECT t.ListNo, RTRIM(t.PackCode) AS PackCode, t.ETA, t.EstArrivalCLLDate, t.ArrivalCLLDate, t.IsDone
          FROM ${INV}PKPendingTrack t WITH (NOLOCK) WHERE t.DocNo = @doc`, 'material-search po pk tracking'),
      ]);
      const cur = normCurrency(h.CurrCode) || PK_DEFAULT_CURRENCY;
      const open = isOpenStatus(h.St);
      const byList = new Map(track.recordset.map(t => [num(t.ListNo), t]));
      const byCode = new Map(track.recordset.map(t => [t.PackCode, t]));
      data = {
        system: 'PK', docuNo: h.DocuNo, found: true,
        orderDate: ymdOf(h.DocuDate), dueDate: ymdOf(h.DeliDate), supplierShipDate: ymdOf(h.SuppShipDate),
        party: h.PurSup || '', shipTo: h.ShipTo || '', poRef: h.PORef || '',
        status: poStatus(h.St), confirmed: false, remark: trim(h.Remark),
        lines: lines.recordset.map(r => {
          const tr = byList.get(num(r.ListNo)) || byCode.get(r.Code);
          const { arrived: trackArrived, date: arrived } = arrivalOf(tr);
          return {
            listNo: num(r.ListNo), code: r.Code, desc: r.Descr || '', qty: num(r.Qty), received: 0, unit: r.Unit || '',
            price: r.GoodPrice == null ? null : num(r.GoodPrice), priceUnit: '', priceType: '',
            currency: cur, amount: r.GoodAmnt == null ? null : num(r.GoodAmnt),
            ordNo: r.OrdNo || '', dueDate: ymdOf(h.DeliDate), eta: tr ? (trackingDate(tr.EstArrivalCLLDate) || trackingDate(tr.ETA)) : null,
            open: open && !trackArrived, arrived,
          };
        }),
      };
    }

    // Totals per currency (kept apart; a PK order has no currency recorded and is counted as THB)
    const totals = new Map();
    for (const l of data.lines) {
      if (l.amount == null) continue;
      totals.set(l.currency, round2((totals.get(l.currency) || 0) + l.amount));
    }
    data.totals = [...totals.entries()].map(([currency, amount]) => ({ currency, amount })).sort((a, b) => a.currency.localeCompare(b.currency));
    data.unpricedLines = data.lines.filter(l => !(l.price != null && l.price > 0)).length;

    console.log(`[MATERIAL SEARCH] po=${docuNo} (${data.system}) → ${data.lines.length} lines in ${Date.now() - t0} ms`);
    res.json({ ok: true, data });
  } catch (err) {
    fail(res, 'MATERIAL SEARCH PO', err);
  }
});

module.exports = { router, searchParts, searchPos };
