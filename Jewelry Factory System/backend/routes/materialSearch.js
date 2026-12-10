/**
 * Route:        GET /api/material-search            (search box: items and orders that start with the text)
 *               GET /api/material-search/item       (?itemNo=  one item: orders, ship-tos, parts, packaging)
 *               GET /api/material-search/order      (?ordNo=   one order: header, lines, parts, packaging)
 * Page/Menu:    Search (menu id `material-search`, Production group) — admin only
 * Description:  "What does this item use, and where is it ordered?" and "What is in this order?", with
 *               quantity, price and currency, customer and ship-to.
 * Data boundary: 100% READ-ONLY. SELECT ... WITH (NOLOCK) only. Live data, no cache.
 *               dbGeneration (orders) + dbInventory (FD findings, PK packaging) + CostDB (Item_Package standard).
 *               Prices are shown in each order's own currency; nothing is converted or added across currencies.
 * Design:       docs/modules/material-forecast.md section 18
 */

const express = require('express');
const router = express.Router();
const { getPool, sql } = require('../db');
const { queryWithDeadlockRetry, isDeadlockError, DB_BUSY_MESSAGE } = require('../utils/deadlockRetry');

const INV = 'dbInventory.dbo.';
const COST = 'CostDB.dbo.';
const MIN_QUERY_LENGTH = 3;
const MAX_QUERY_LENGTH = 40;
const SEARCH_LIMIT = 20;   // rows per group in the search box
const ITEM_ORDER_CAP = 2000; // order lines read for one item (newest first)

const trim = (s) => (s == null ? '' : String(s).trim());
const num = (n) => Number(n) || 0;
const ymdOf = (d) => (d instanceof Date && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : null);
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

/** LIKE pattern for "starts with": wildcard characters typed by the user are escaped, never interpreted */
const likePrefix = (text) => `${text.replace(/[[%_]/g, (m) => `[${m}]`)}%`;

/** Cleans a code typed by the user; null when it cannot be a code */
function cleanCode(value, min) {
  const text = trim(value);
  if (text.length < min || text.length > MAX_QUERY_LENGTH) return null;
  return text;
}

/** Sends the standard error envelope (503 when the database is busy) */
function fail(res, label, err) {
  if (isDeadlockError(err)) {
    console.error(`❌ [${label}] deadlock after retries`);
    return res.status(503).json({ ok: false, error: DB_BUSY_MESSAGE });
  }
  console.error(`❌ [${label}]`, err);
  return res.status(500).json({ ok: false, error: err.message });
}

/** Customer names (small table): code → name */
async function loadCustomerNames(pool) {
  const r = await queryWithDeadlockRetry(() => pool.request(),
    'SELECT RTRIM(CustCode) AS CustCode, RTRIM(ISNULL(CustNameEng, \'\')) AS CustNameEng, RTRIM(ISNULL(CustName, \'\')) AS CustName FROM GMCust WITH (NOLOCK)',
    'material-search customers');
  const map = new Map();
  for (const x of r.recordset) map.set(x.CustCode, x.CustNameEng || x.CustName || '');
  return map;
}

/** Packaging descriptions by code, from the PK stock and need documents */
async function loadPackagingNames(pool, codes) {
  const names = new Map();
  const list = [...new Set(codes)].filter(Boolean).slice(0, 200);
  if (list.length === 0) return names;
  const params = list.map((_, i) => `@c${i}`).join(', ');
  const build = () => {
    const req = pool.request();
    list.forEach((c, i) => req.input(`c${i}`, sql.VarChar(40), c));
    return req;
  };
  const r = await queryWithDeadlockRetry(build, `
    SELECT RTRIM(x.GoodCode) AS GoodCode, MAX(RTRIM(x.GoodDesc)) AS GoodDesc
    FROM (
      SELECT GoodCode, GoodDesc FROM ${INV}PKInStockDT WITH (NOLOCK) WHERE RTRIM(GoodCode) IN (${params})
      UNION ALL
      SELECT GoodCode, GoodDesc FROM ${INV}PKReqStockDT WITH (NOLOCK) WHERE RTRIM(GoodCode) IN (${params})
    ) x
    GROUP BY RTRIM(x.GoodCode)`, 'material-search packaging names');
  for (const x of r.recordset) names.set(x.GoodCode, x.GoodDesc || '');
  return names;
}

// ── Search box: items and orders that start with the text ──
router.get('/', async (req, res) => {
  const t0 = Date.now();
  try {
    const q = cleanCode(req.query.q, MIN_QUERY_LENGTH);
    if (!q) return res.status(400).json({ ok: false, error: `Type at least ${MIN_QUERY_LENGTH} characters` });
    const pool = await getPool();
    const withPattern = () => pool.request().input('p', sql.VarChar(100), likePrefix(q));

    // Items: one row per item with how many order lines carry it (one more row read than shown, to flag "more")
    const itemSql = `
      SELECT TOP (${SEARCH_LIMIT + 1}) RTRIM(d.ItemNo) AS ItemNo, COUNT(*) AS Lines, COUNT(DISTINCT d.OrdNo) AS Orders
      FROM OrdDT d WITH (NOLOCK)
      WHERE d.ItemNo LIKE @p
      GROUP BY RTRIM(d.ItemNo)
      ORDER BY RTRIM(d.ItemNo)`;
    // Orders: newest first
    const orderSql = `
      SELECT TOP (${SEARCH_LIMIT + 1}) RTRIM(h.OrdNo) AS OrdNo, RTRIM(h.CustCode) AS CustCode, RTRIM(h.CustMultiAddr) AS ShipTo,
        h.OrdDate, RTRIM(ISNULL(h.CloseStatus, '')) AS CloseStatus
      FROM OrdHD h WITH (NOLOCK)
      WHERE h.OrdNo LIKE @p
      ORDER BY h.OrdDate DESC, h.OrdNo DESC`;

    const [itemRes, orderRes, custNames] = await Promise.all([
      queryWithDeadlockRetry(withPattern, itemSql, 'material-search items'),
      queryWithDeadlockRetry(withPattern, orderSql, 'material-search orders'),
      loadCustomerNames(pool),
    ]);

    const cut = (rows) => ({ rows: rows.slice(0, SEARCH_LIMIT), more: rows.length > SEARCH_LIMIT });
    const items = cut(itemRes.recordset);
    const orders = cut(orderRes.recordset);
    console.log(`[MATERIAL SEARCH] q="${q}" → ${items.rows.length} items, ${orders.rows.length} orders in ${Date.now() - t0} ms`);
    res.json({
      ok: true,
      data: {
        q,
        items: items.rows.map(r => ({ itemNo: r.ItemNo, lines: num(r.Lines), orders: num(r.Orders) })),
        itemsMore: items.more,
        orders: orders.rows.map(r => ({
          ordNo: r.OrdNo, custCode: r.CustCode, custName: custNames.get(r.CustCode) || '', shipTo: r.ShipTo,
          orderDate: ymdOf(r.OrdDate), closed: r.CloseStatus === 'Y',
        })),
        ordersMore: orders.more,
      },
    });
  } catch (err) {
    fail(res, 'MATERIAL SEARCH', err);
  }
});

// ── One item: where it is ordered, what it uses ──
router.get('/item', async (req, res) => {
  const t0 = Date.now();
  try {
    const itemNo = cleanCode(req.query.itemNo, 1);
    if (!itemNo) return res.status(400).json({ ok: false, error: 'itemNo is required' });
    const pool = await getPool();
    const withItem = () => pool.request().input('item', sql.VarChar(40), itemNo);

    // Order lines of the item, newest first (ItemNo is in the OrdDT index, so this stays fast)
    const linesSql = `
      SELECT TOP (${ITEM_ORDER_CAP + 1}) RTRIM(h.OrdNo) AS OrdNo, d.OrdLineNo, ISNULL(d.ItemQty, 0) AS ItemQty,
        ISNULL(d.FinishQty, 0) AS FinishQty, d.ItemPrice, RTRIM(h.CurrCode) AS CurrCode, RTRIM(h.CustCode) AS CustCode,
        RTRIM(h.CustMultiAddr) AS ShipTo, h.OrdDate, h.DueDate, h.CustDueDate, RTRIM(ISNULL(h.CloseStatus, '')) AS CloseStatus,
        RTRIM(d.ItemDesc) AS ItemDesc
      FROM OrdDT d WITH (NOLOCK)
      INNER JOIN OrdHD h WITH (NOLOCK) ON h.OrdNo = d.OrdNo
      WHERE d.ItemNo = @item
      ORDER BY h.OrdDate DESC, h.OrdNo DESC, d.OrdLineNo`;
    // Findings used: need on the item's order lines; per piece = need / pieces ordered on those lines
    const fdSql = `
      SELECT RTRIM(f.FidCode) AS FidCode, MAX(RTRIM(f.FidDesc)) AS FidDesc, COUNT(DISTINCT f.OrdNo) AS Orders,
        SUM(ISNULL(f.FindingQty, 0)) AS FindingQty, SUM(ISNULL(o.ItemQty, 0)) AS ItemQty
      FROM ${INV}FDOrdStockDT f WITH (NOLOCK)
      INNER JOIN OrdDT o WITH (NOLOCK) ON o.OrdNo = f.OrdNo AND o.OrdLineNo = f.OrdLineNo
      WHERE o.ItemNo = @item AND ISNULL(f.FidCode, '') <> ''
      GROUP BY RTRIM(f.FidCode)
      ORDER BY RTRIM(f.FidCode)`;
    // Packaging that PK holds per order for this item (labels only)
    const pkSql = `
      SELECT RTRIM(r.GoodCode) AS GoodCode, MAX(RTRIM(r.GoodDesc)) AS GoodDesc, COUNT(DISTINCT r.OrdNo) AS Orders
      FROM ${INV}PKReqStockDT r WITH (NOLOCK)
      WHERE RTRIM(r.ItemNo) = @item AND ISNULL(r.OrdNo, '') <> '' AND ISNULL(r.GoodCode, '') <> ''
      GROUP BY RTRIM(r.GoodCode)
      ORDER BY RTRIM(r.GoodCode)`;
    // Standard packaging list (Item Cost program): per ship-to, one code per slot
    const stdSql = `
      SELECT RTRIM(p.CustMultiAddr) AS ShipTo, RTRIM(p.ItemCust) AS ItemCust, RTRIM(p.Part_no) AS Slot, RTRIM(p.PackCode) AS PackCode
      FROM ${COST}Item_Package p WITH (NOLOCK)
      WHERE RTRIM(p.GoodCode) = @item
      ORDER BY RTRIM(p.CustMultiAddr), RTRIM(p.Part_no)`;

    const [linesRes, fdRes, pkRes, stdRes, custNames] = await Promise.all([
      queryWithDeadlockRetry(withItem, linesSql, 'material-search item lines'),
      queryWithDeadlockRetry(withItem, fdSql, 'material-search item findings'),
      queryWithDeadlockRetry(withItem, pkSql, 'material-search item pk'),
      queryWithDeadlockRetry(withItem, stdSql, 'material-search item standard'),
      loadCustomerNames(pool),
    ]);
    const pkNames = await loadPackagingNames(pool, stdRes.recordset.map(r => r.PackCode));

    const truncated = linesRes.recordset.length > ITEM_ORDER_CAP;
    const rows = linesRes.recordset.slice(0, ITEM_ORDER_CAP);
    const orders = rows.map(r => ({
      ordNo: r.OrdNo, ordLineNo: num(r.OrdLineNo), itemQty: num(r.ItemQty), finishQty: num(r.FinishQty),
      price: r.ItemPrice == null ? null : num(r.ItemPrice), currency: r.CurrCode || '',
      custCode: r.CustCode, custName: custNames.get(r.CustCode) || '', shipTo: r.ShipTo,
      orderDate: ymdOf(r.OrdDate), factoryDue: ymdOf(r.DueDate), custDue: ymdOf(r.CustDueDate),
      closed: r.CloseStatus === 'Y',
    }));

    // Summary per ship-to (customer + ship-to), amounts per currency, never mixed
    const groups = new Map();
    for (const o of orders) {
      const key = `${o.custCode}|${o.shipTo}`;
      let g = groups.get(key);
      if (!g) { g = { custCode: o.custCode, custName: o.custName, shipTo: o.shipTo, orderNos: new Set(), qty: 0, money: new Map() }; groups.set(key, g); }
      g.orderNos.add(o.ordNo);
      g.qty += o.itemQty;
      const cur = o.currency || '—';
      let m = g.money.get(cur);
      if (!m) { m = { currency: cur, amount: 0, minPrice: null, maxPrice: null, unpricedQty: 0 }; g.money.set(cur, m); }
      if (o.price == null || o.price <= 0) {
        m.unpricedQty += o.itemQty;
      } else {
        m.amount += o.itemQty * o.price;
        m.minPrice = m.minPrice == null ? o.price : Math.min(m.minPrice, o.price);
        m.maxPrice = m.maxPrice == null ? o.price : Math.max(m.maxPrice, o.price);
      }
    }
    const byShipTo = [...groups.values()]
      .map(g => ({
        custCode: g.custCode, custName: g.custName, shipTo: g.shipTo, orders: g.orderNos.size, qty: g.qty,
        money: [...g.money.values()].map(m => ({ ...m, amount: round2(m.amount) })).sort((a, b) => a.currency.localeCompare(b.currency)),
      }))
      .sort((a, b) => b.qty - a.qty || a.shipTo.localeCompare(b.shipTo));

    // Standard packaging grouped by ship-to
    const stdMap = new Map();
    for (const r of stdRes.recordset) {
      const key = r.ShipTo || '';
      if (!stdMap.has(key)) stdMap.set(key, { shipTo: key, itemCust: r.ItemCust || '', slots: [] });
      stdMap.get(key).slots.push({ slot: r.Slot, code: r.PackCode, desc: pkNames.get(r.PackCode) || '' });
    }

    console.log(`[MATERIAL SEARCH] item=${itemNo} → ${orders.length} lines, ${fdRes.recordset.length} findings in ${Date.now() - t0} ms`);
    res.json({
      ok: true,
      data: {
        itemNo,
        itemDesc: trim((rows.find(r => trim(r.ItemDesc)) || {}).ItemDesc),
        found: orders.length > 0,
        truncated,
        orders,
        byShipTo,
        findings: fdRes.recordset.map(r => ({
          code: r.FidCode, desc: r.FidDesc || '', orders: num(r.Orders),
          perPiece: num(r.ItemQty) > 0 ? num(r.FindingQty) / num(r.ItemQty) : null,
        })),
        pkPerOrder: pkRes.recordset.map(r => ({ code: r.GoodCode, desc: r.GoodDesc || '', orders: num(r.Orders) })),
        standard: [...stdMap.values()],
      },
    });
  } catch (err) {
    fail(res, 'MATERIAL SEARCH ITEM', err);
  }
});

// ── One order: header, lines, parts and packaging per line ──
router.get('/order', async (req, res) => {
  const t0 = Date.now();
  try {
    const ordNo = cleanCode(req.query.ordNo, 1);
    if (!ordNo) return res.status(400).json({ ok: false, error: 'ordNo is required' });
    const pool = await getPool();
    const withOrder = () => pool.request().input('ord', sql.VarChar(40), ordNo);

    // No index supports OrdNo lookups: each read below scans once (see CLAUDE.md), so keep them to these four
    const headSql = `
      SELECT TOP 1 RTRIM(h.OrdNo) AS OrdNo, RTRIM(h.CustCode) AS CustCode, RTRIM(h.CustMultiAddr) AS ShipTo,
        RTRIM(h.CurrCode) AS CurrCode, RTRIM(h.ProFac) AS ProFac, h.OrdDate, h.DueDate, h.CustDueDate,
        RTRIM(ISNULL(h.CloseStatus, '')) AS CloseStatus
      FROM OrdHD h WITH (NOLOCK)
      WHERE h.OrdNo = @ord`;
    const linesSql = `
      SELECT d.OrdLineNo, RTRIM(d.ItemNo) AS ItemNo, RTRIM(d.ItemDesc) AS ItemDesc,
        ISNULL(d.ItemQty, 0) AS ItemQty, ISNULL(d.FinishQty, 0) AS FinishQty, d.ItemPrice
      FROM OrdDT d WITH (NOLOCK)
      WHERE d.OrdNo = @ord
      ORDER BY d.OrdLineNo`;
    const fdSql = `
      SELECT f.OrdLineNo, RTRIM(f.FidCode) AS FidCode, RTRIM(f.FidDesc) AS FidDesc,
        ISNULL(f.FindingQty, 0) AS FindingQty, ISNULL(f.IssQty, 0) AS IssQty, RTRIM(ISNULL(f.IssStatus, '')) AS IssStatus
      FROM ${INV}FDOrdStockDT f WITH (NOLOCK)
      WHERE f.OrdNo = @ord AND ISNULL(f.FidCode, '') <> ''
      ORDER BY f.OrdLineNo, RTRIM(f.FidCode)`;
    const pkSql = `
      SELECT r.OrdLineNo, RTRIM(r.ItemNo) AS ItemNo, RTRIM(r.GoodCode) AS GoodCode, RTRIM(r.GoodDesc) AS GoodDesc,
        ISNULL(r.GoodQty, 0) AS GoodQty
      FROM ${INV}PKReqStockDT r WITH (NOLOCK)
      WHERE r.OrdNo = @ord AND ISNULL(r.GoodCode, '') <> ''
      ORDER BY RTRIM(r.GoodCode)`;

    const [headRes, linesRes, fdRes, pkRes, custNames] = await Promise.all([
      queryWithDeadlockRetry(withOrder, headSql, 'material-search order head'),
      queryWithDeadlockRetry(withOrder, linesSql, 'material-search order lines'),
      queryWithDeadlockRetry(withOrder, fdSql, 'material-search order findings'),
      queryWithDeadlockRetry(withOrder, pkSql, 'material-search order pk'),
      loadCustomerNames(pool),
    ]);
    const head = headRes.recordset[0];
    if (!head) return res.json({ ok: true, data: { ordNo, found: false } });

    const lines = linesRes.recordset.map(r => ({
      ordLineNo: num(r.OrdLineNo), itemNo: r.ItemNo, itemDesc: r.ItemDesc || '',
      itemQty: num(r.ItemQty), finishQty: num(r.FinishQty),
      price: r.ItemPrice == null ? null : num(r.ItemPrice),
      findings: [], packaging: [],
    }));
    const byLine = new Map(lines.map(l => [l.ordLineNo, l]));
    const firstByItem = new Map();
    for (const l of lines) if (!firstByItem.has(l.itemNo)) firstByItem.set(l.itemNo, l);

    for (const r of fdRes.recordset) {
      const line = byLine.get(num(r.OrdLineNo));
      if (line) line.findings.push({ code: r.FidCode, desc: r.FidDesc || '', need: num(r.FindingQty), issued: num(r.IssQty), issueStatus: r.IssStatus });
    }
    // PK rows mostly have no line number: match by item, as the readiness page does
    for (const r of pkRes.recordset) {
      const line = byLine.get(num(r.OrdLineNo)) || firstByItem.get(r.ItemNo);
      if (line) line.packaging.push({ code: r.GoodCode, desc: r.GoodDesc || '', qty: num(r.GoodQty) });
    }

    const priced = lines.filter(l => l.price != null && l.price > 0);
    const total = round2(priced.reduce((s, l) => s + l.itemQty * l.price, 0));
    console.log(`[MATERIAL SEARCH] order=${ordNo} → ${lines.length} lines in ${Date.now() - t0} ms`);
    res.json({
      ok: true,
      data: {
        ordNo: head.OrdNo,
        found: true,
        custCode: head.CustCode, custName: custNames.get(head.CustCode) || '', shipTo: head.ShipTo,
        currency: head.CurrCode || '', proFac: head.ProFac || '',
        orderDate: ymdOf(head.OrdDate), factoryDue: ymdOf(head.DueDate), custDue: ymdOf(head.CustDueDate),
        closed: head.CloseStatus === 'Y',
        totalQty: lines.reduce((s, l) => s + l.itemQty, 0),
        total, unpricedLines: lines.length - priced.length,
        lines,
      },
    });
  } catch (err) {
    fail(res, 'MATERIAL SEARCH ORDER', err);
  }
});

module.exports = router;
