/**
 * Standard packaging list per item and ship-to (CostDB.Item_Package, written by the Item Cost program).
 * Read-only reference: the list holds one code per slot (A = accessories, C = cards/boxes/pouches, T = labels) and
 * NO quantity, so nothing here counts a need or a shortage (docs/modules/material-forecast.md section 21).
 * Used by the Material Readiness line drawer and the Search page (item and order drawers).
 */

const { sql } = require('../db');
const { queryWithDeadlockRetry } = require('../utils/deadlockRetry');

const INV = 'dbInventory.dbo.';
const COST = 'CostDB.dbo.';
const MAX_ITEMS = 200; // items per call
const MAX_CODES = 400; // codes per stock read

const trim = (s) => (s == null ? '' : String(s).trim());
const num = (n) => Number(n) || 0;
const oneLine = (s) => s.replace(/\s+/g, ' ').trim();

/** Parameterized "IN (@p0, @p1, ...)" list over a request; returns the placeholder text */
function bindList(req, prefix, values, type) {
  values.forEach((v, i) => req.input(`${prefix}${i}`, type, v));
  return values.map((_, i) => `@${prefix}${i}`).join(', ');
}

/**
 * Standard slots of the given items, grouped by item and ship-to.
 * @param {Array<string>} itemNos
 * @returns {Promise<Map<string, Array<{slot:string, code:string, itemCust:string}>>>} key = `${itemNo}|${shipTo}`
 */
async function loadStandardSlots(pool, itemNos) {
  const items = [...new Set(itemNos.map(trim))].filter(Boolean).slice(0, MAX_ITEMS);
  const bySlot = new Map();
  if (items.length === 0) return bySlot;
  const build = () => {
    const req = pool.request();
    bindList(req, 'i', items, sql.VarChar(40));
    return req;
  };
  const params = items.map((_, i) => `@i${i}`).join(', ');
  const r = await queryWithDeadlockRetry(build, `
    SELECT RTRIM(p.GoodCode) AS ItemNo, RTRIM(p.CustMultiAddr) AS ShipTo, RTRIM(p.ItemCust) AS ItemCust,
      RTRIM(p.Part_no) AS Slot, RTRIM(p.PackCode) AS PackCode
    FROM ${COST}Item_Package p WITH (NOLOCK)
    WHERE RTRIM(p.GoodCode) IN (${params}) AND ISNULL(p.PackCode, '') <> ''
    ORDER BY RTRIM(p.GoodCode), RTRIM(p.CustMultiAddr), RTRIM(p.Part_no)`, 'packaging standard slots');
  for (const x of r.recordset) {
    const key = `${x.ItemNo}|${x.ShipTo || ''}`;
    if (!bySlot.has(key)) bySlot.set(key, []);
    // The same slot and code can be saved twice for one ship-to: show it once
    if (bySlot.get(key).some(s => s.slot === x.Slot && s.code === x.PackCode)) continue;
    bySlot.get(key).push({ slot: x.Slot, code: x.PackCode, itemCust: x.ItemCust || '' });
  }
  return bySlot;
}

/**
 * Master data and stock of packaging codes: description, type, unit, minimum stock, balance (received - issued).
 * @returns {Promise<Map<string, object>>} by code
 */
async function loadPackagingInfo(pool, codes) {
  const list = [...new Set(codes.map(trim))].filter(Boolean).slice(0, MAX_CODES);
  const info = new Map();
  if (list.length === 0) return info;
  const params = list.map((_, i) => `@c${i}`).join(', ');
  const build = () => {
    const req = pool.request();
    bindList(req, 'c', list, sql.VarChar(40));
    return req;
  };
  const [masterRes, stockRes, nameRes] = await Promise.all([
    queryWithDeadlockRetry(build, `
      SELECT RTRIM(m.PackCode) AS PackCode, RTRIM(m.Type) AS Type, RTRIM(m.PackDes) AS PackDes, RTRIM(m.PackUnit) AS PackUnit,
        RTRIM(m.PackSize) AS PackSize, m.Min_Stock
      FROM ${COST}Packaging_MasterFile m WITH (NOLOCK)
      WHERE RTRIM(m.PackCode) IN (${params})`, 'packaging standard master'),
    queryWithDeadlockRetry(build, `
      SELECT x.GoodCode, SUM(x.InQty) AS InQty, SUM(x.OutQty) AS OutQty, COUNT(*) AS Movements
      FROM (
        SELECT RTRIM(i.GoodCode) AS GoodCode, ISNULL(i.GoodQty, 0) AS InQty, 0 AS OutQty
        FROM ${INV}PKInStockDT i WITH (NOLOCK) WHERE RTRIM(i.GoodCode) IN (${params})
        UNION ALL
        SELECT RTRIM(o.GoodCode), 0, ISNULL(o.GoodQty, 0)
        FROM ${INV}PKOutStockDT o WITH (NOLOCK) WHERE RTRIM(o.GoodCode) IN (${params})
      ) x
      GROUP BY x.GoodCode`, 'packaging standard stock'),
    queryWithDeadlockRetry(build, `
      SELECT RTRIM(i.GoodCode) AS GoodCode, MAX(RTRIM(i.GoodDesc)) AS GoodDesc
      FROM ${INV}PKInStockDT i WITH (NOLOCK)
      WHERE RTRIM(i.GoodCode) IN (${params})
      GROUP BY RTRIM(i.GoodCode)`, 'packaging standard names'),
  ]);
  const master = new Map(masterRes.recordset.map(r => [r.PackCode, r]));
  const stock = new Map(stockRes.recordset.map(r => [r.GoodCode, r]));
  const names = new Map(nameRes.recordset.map(r => [r.GoodCode, r.GoodDesc]));
  for (const code of list) {
    const m = master.get(code) || {};
    const s = stock.get(code);
    const movements = s ? num(s.Movements) : 0;
    const balance = s ? num(s.InQty) - num(s.OutQty) : 0;
    const minStock = num(m.Min_Stock);
    // noRecord: no stock movement at all, the balance means nothing. negative: more issued than received, not verified.
    let stockState = 'ok';
    if (movements === 0) stockState = 'noRecord';
    else if (balance < 0) stockState = 'negative';
    else if (minStock > 0 && balance < minStock) stockState = 'low';
    info.set(code, {
      // Master description first (the stock documents sometimes hold notes such as "code for receiving"); text is kept on one line
      desc: oneLine(trim(m.PackDes)) || oneLine(trim(names.get(code))) || trim(m.Type),
      type: trim(m.Type), unit: trim(m.PackUnit), size: trim(m.PackSize),
      balance: movements === 0 ? null : balance,
      minStock: minStock > 0 ? minStock : null,
      stockState,
    });
  }
  return info;
}

/**
 * Standard list of each requested (item, ship-to): slots with code, type, description, balance and stock state.
 * @param {Array<{itemNo:string, shipTo:string}>} pairs
 * @returns {Promise<Map<string, {itemCust:string, slots:Array}>>} key = `${itemNo}|${shipTo}`; missing key = no standard
 */
async function loadStandard(pool, pairs) {
  const slots = await loadStandardSlots(pool, pairs.map(p => p.itemNo));
  const wanted = new Set(pairs.map(p => `${trim(p.itemNo)}|${trim(p.shipTo)}`));
  const used = [...wanted].filter(k => slots.has(k));
  const info = await loadPackagingInfo(pool, used.flatMap(k => slots.get(k).map(s => s.code)));
  const out = new Map();
  for (const key of used) {
    const rows = slots.get(key);
    out.set(key, {
      itemCust: (rows.find(r => r.itemCust) || {}).itemCust || '',
      slots: rows.map(r => ({ slot: r.slot, code: r.code, isLabel: /^PKT/i.test(r.code), ...(info.get(r.code) || {}) })),
    });
  }
  return out;
}

/** Every ship-to standard list of one item (Search item drawer) */
async function loadStandardOfItem(pool, itemNo) {
  const slots = await loadStandardSlots(pool, [itemNo]);
  const keys = [...slots.keys()];
  const info = await loadPackagingInfo(pool, keys.flatMap(k => slots.get(k).map(s => s.code)));
  return keys.map(key => {
    const rows = slots.get(key);
    return {
      shipTo: key.slice(key.indexOf('|') + 1),
      itemCust: (rows.find(r => r.itemCust) || {}).itemCust || '',
      slots: rows.map(r => ({ slot: r.slot, code: r.code, isLabel: /^PKT/i.test(r.code), ...(info.get(r.code) || {}) })),
    };
  }).sort((a, b) => a.shipTo.localeCompare(b.shipTo));
}

module.exports = { loadStandard, loadStandardOfItem, loadStandardSlots, loadPackagingInfo };
