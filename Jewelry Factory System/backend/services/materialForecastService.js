/**
 * Material Readiness — pure in-memory calculation (no database access here).
 *
 * Input rows are already read by routes/materialForecast.js. This module:
 *   1. builds the remaining need of every open order line (findings from FD, packaging from PK),
 *   2. allocates on-hand stock to lines in due-date order (earliest first; a short line still
 *      reserves what is available),
 *   3. allocates open purchase orders (findings only) to the remaining shortages,
 *   4. decides packaging labels (PKT) per order from their own purchase order and arrival, not from stock,
 *   5. assigns one bucket per line.
 *
 * Design: docs/modules/material-forecast.md (sections 5 to 7).
 */

/** Bucket ids in order of severity (worst first). Labels live in the frontend config. */
const BUCKETS = ['shortDueSoon', 'shortWaiting', 'noRecipe', 'readyDueSoon', 'readyLater', 'done'];

const EPS = 1e-6;
const round4 = (n) => Math.round((Number(n) || 0) * 10000) / 10000;

/** 'YYYY-MM-DD' → day number (UTC based, so no timezone drift). */
const dayNo = (ymd) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / 86400000;
};
const dayDiff = (a, b) => dayNo(a) - dayNo(b);
const maxYmd = (a, b) => (!a ? b : !b ? a : (a > b ? a : b));

const lineKey = (ordNo, ordLineNo) => `${ordNo}|${ordLineNo}`;

/**
 * Labels (ticket, polybag label, other label: codes PKT...) are printed and bought per order and show almost no stock
 * movement, so a stock balance says nothing about them (checked 2026-12-10: PKT04-016 looked 83,575 short with
 * every one of its 171 orders' labels already arrived). They are decided by the purchase order of the same order and code.
 */
const isLabelCode = (code) => /^PKT/i.test(code);

/**
 * Labels the factory makes itself, so they never have a purchase order (user, 2026-12-10: "PKT04-003/004/005 are made in-house").
 * With no PO they count as covered and show "Made in-house", not "Not verified".
 */
const IN_HOUSE_LABELS = new Set(['PKT04-003', 'PKT04-004', 'PKT04-005']);
const partKey = (kind, code) => `${kind}:${code}`;

/** Due-date order, nulls last, tie-breakers order number and line number (deterministic output). */
function compareByDue(a, b) {
  if (a.due !== b.due) {
    if (!a.due) return 1;
    if (!b.due) return -1;
    return a.due < b.due ? -1 : 1;
  }
  if (a.ordNo !== b.ordNo) return a.ordNo < b.ordNo ? -1 : 1;
  return a.ordLineNo - b.ordLineNo;
}

/**
 * @param {object} input
 * @param {Array} input.lines       open order lines: { ordNo, ordLineNo, itemNo, custCode, proFac, itemQty, finishQty, factoryDue, custDue, inRange, overdueExtra }
 * @param {Array} input.fdRows      FD need rows: { ordNo, ordLineNo, code, desc, findingQty, issQty, issStatus, fidDueDate }
 * @param {Array} input.pkRows      PK need rows: { ordNo, ordLineNo, itemNo, code, desc, type, goodQty }
 * @param {Array} input.fdBalances  { code, desc, unit, balance, inQty, outQty }
 * @param {Array} input.fdIncoming  open PO lots: { code, openQty, eta, etaSource, docNo, vendorCode }
 * @param {Array} input.pkBalances  { code, desc, balance, inQty, outQty }
 * @param {Array} input.pkLabelPos  label PO lines per order: { ordNo, code, docNo, listNo, arrived, arrivedDate, eta }
 * @param {object} options          { today, nearDueDays, dateBasis: 'factory'|'customer', material: 'both'|'findings'|'packaging' }
 */
function buildMaterialForecast(input, options) {
  const { today, nearDueDays, dateBasis, material } = options;
  const useFindings = material !== 'packaging';
  const usePackaging = material !== 'findings';

  // ── Parts registry (stock on hand + flags) ──
  const parts = new Map();
  const getPart = (kind, code, desc, unit) => {
    const key = partKey(kind, code);
    let p = parts.get(key);
    if (!p) {
      p = {
        kind, code, desc: desc || '', unit: unit || '',
        balance: 0, inQty: 0, outQty: 0, inLedger: false, noBaseline: false, baselineReason: null,
        available: 0, openNeed: 0, allocated: 0, shortage: 0,
        lots: [], incomingOpen: 0, incomingUsed: 0, incomingOverdue: 0, overdueEta: null, lineCount: 0,
        viaPo: kind === 'packaging' && isLabelCode(code), noPoLines: 0, inHouseLines: 0, labelNextEta: null,
      };
      parts.set(key, p);
    }
    if (!p.desc && desc) p.desc = desc;
    if (!p.unit && unit) p.unit = unit;
    return p;
  };

  // Stock not verified (noBaseline): the figure cannot be trusted yet, so it never makes a line "short".
  //   negative          balance below zero
  //   issuedNoReceipt   findings issued without any receipt in the FD ledger
  //   noRecord          packaging with no stock movement at all (e.g. UPC / polybag labels printed per order)
  for (const b of input.fdBalances) {
    const p = getPart('finding', b.code, b.desc, b.unit);
    p.balance = round4(b.balance); p.inQty = round4(b.inQty); p.outQty = round4(b.outQty); p.inLedger = true;
    if (p.balance < -EPS) p.baselineReason = 'negative';
    else if (p.outQty > EPS && p.inQty <= EPS) p.baselineReason = 'issuedNoReceipt';
  }
  for (const b of input.pkBalances) {
    const p = getPart('packaging', b.code, b.desc, 'PC');
    p.balance = round4(b.balance); p.inQty = round4(b.inQty); p.outQty = round4(b.outQty); p.inLedger = true;
    if (p.balance < -EPS && !isLabelCode(b.code)) p.baselineReason = 'negative';
  }

  // ── Lines ──
  const lines = new Map();
  const linesByOrdItem = new Map(); // `${ordNo}|${itemNo}` → lines, for PK rows without OrdLineNo
  for (const l of input.lines) {
    const key = lineKey(l.ordNo, l.ordLineNo);
    if (lines.has(key)) continue; // OrdDT keys are not unique: keep the first row only
    const line = {
      ...l,
      due: dateBasis === 'customer' ? l.custDue : l.factoryDue,
      fdRowCount: 0, allIssued: true, hasPackaging: false, fidDueDate: null,
      needs: new Map(), labelNeeds: new Map(), results: [], labelResults: [],
    };
    lines.set(key, line);
    const oi = `${l.ordNo}|${l.itemNo}`;
    if (!linesByOrdItem.has(oi)) linesByOrdItem.set(oi, []);
    linesByOrdItem.get(oi).push(line);
  }
  for (const list of linesByOrdItem.values()) list.sort((a, b) => a.ordLineNo - b.ordLineNo);

  const addNeed = (line, kind, code, qty, desc, unit) => {
    if (qty <= EPS) return;
    getPart(kind, code, desc, unit);
    const key = partKey(kind, code);
    line.needs.set(key, round4((line.needs.get(key) || 0) + qty));
  };

  // Findings (FD): remaining = FindingQty - IssQty on rows not yet issued. FindingQty is already in the stock unit.
  for (const r of input.fdRows) {
    const line = lines.get(lineKey(r.ordNo, r.ordLineNo));
    if (!line) continue; // closed order, or order line not found
    line.fdRowCount++;
    if (r.issStatus !== 'Y') line.allIssued = false;
    if (r.fidDueDate && (!line.fidDueDate || r.fidDueDate < line.fidDueDate)) line.fidDueDate = r.fidDueDate;
    if (useFindings && r.issStatus !== 'Y') addNeed(line, 'finding', r.code, Math.max(r.findingQty - r.issQty, 0), r.desc, null);
  }

  for (const line of lines.values()) {
    line.hasFindings = line.fdRowCount > 0;
    line.started = line.hasFindings && line.allIssued; // findings issued to production
    line.finished = line.itemQty > 0 && line.finishQty >= line.itemQty;
    line.isDone = line.started || line.finished;
  }

  // Packaging (PK): OrdLineNo is usually empty, so match by order + item (first line of that item).
  if (usePackaging) {
    for (const r of input.pkRows) {
      let line = r.ordLineNo != null ? lines.get(lineKey(r.ordNo, r.ordLineNo)) : null;
      if (!line) line = (linesByOrdItem.get(`${r.ordNo}|${r.itemNo}`) || [])[0];
      if (!line) continue;
      line.hasPackaging = true;
      if (line.isDone) continue;
      if (isLabelCode(r.code)) {
        // Decided by the label's own purchase order below, never by stock
        if (r.goodQty > EPS) {
          getPart('packaging', r.code, r.desc, 'PC');
          const key = partKey('packaging', r.code);
          line.labelNeeds.set(key, { code: r.code, need: round4((line.labelNeeds.get(key)?.need || 0) + r.goodQty) });
        }
      } else {
        addNeed(line, 'packaging', r.code, r.goodQty, r.desc, 'PC');
      }
    }
  }

  // "Has recipe" follows the material being looked at; with both, findings decide (packaging is optional on many orders).
  for (const line of lines.values()) {
    line.hasRecipe = material === 'packaging' ? line.hasPackaging : line.hasFindings;
  }

  // Packaging that is needed but has no stock record at all; then the starting availability of every part.
  for (const p of parts.values()) {
    if (p.kind === 'packaging' && !p.inLedger && !p.viaPo) p.baselineReason = 'noRecord';
    p.noBaseline = !!p.baselineReason;
    p.available = p.noBaseline ? 0 : Math.max(p.balance, 0);
  }

  // ── Pass 1: allocate on-hand stock in due-date order ──
  const queue = [...lines.values()].filter(l => !l.isDone && (l.needs.size > 0 || l.labelNeeds.size > 0)).sort(compareByDue);
  for (const line of queue) {
    for (const [key, need] of line.needs) {
      const p = parts.get(key);
      p.openNeed = round4(p.openNeed + need);
      p.lineCount++;
      if (p.noBaseline) {
        line.results.push({ key, need, allocated: 0, shortage: 0, unverified: true });
        continue;
      }
      const take = Math.min(p.available, need);
      p.available = round4(p.available - take);
      p.allocated = round4(p.allocated + take);
      const shortage = round4(need - take);
      p.shortage = round4(p.shortage + shortage);
      line.results.push({ key, need, allocated: round4(take), shortage, unverified: false });
    }
  }

  // ── Pass 2: allocate open purchase orders (findings only) to the shortages ──
  // A PO whose expected arrival is before today is overdue: it covers no line (decided 2026-12-08),
  // but its quantity and earliest date are kept so short lines can show "PO overdue" to chase.
  for (const lot of input.fdIncoming) {
    const p = getPart('finding', lot.code, null, null);
    if (lot.eta && lot.eta < today) {
      p.incomingOverdue = round4(p.incomingOverdue + lot.openQty);
      if (!p.overdueEta || lot.eta < p.overdueEta) p.overdueEta = lot.eta;
      continue;
    }
    p.lots.push({ ...lot, left: lot.openQty });
    p.incomingOpen = round4(p.incomingOpen + lot.openQty);
  }
  for (const p of parts.values()) {
    p.lots.sort((a, b) => {
      if (a.eta !== b.eta) { if (!a.eta) return 1; if (!b.eta) return -1; return a.eta < b.eta ? -1 : 1; }
      return String(a.docNo).localeCompare(String(b.docNo));
    });
  }
  for (const line of queue) {
    for (const res of line.results) {
      if (res.shortage <= EPS) continue;
      const p = parts.get(res.key);
      let left = res.shortage;
      let eta = null;
      let etaUnknown = false;
      for (const lot of p.lots) {
        if (left <= EPS) break;
        if (lot.left <= EPS) continue;
        const take = Math.min(lot.left, left);
        lot.left = round4(lot.left - take);
        left = round4(left - take);
        p.incomingUsed = round4(p.incomingUsed + take);
        if (lot.eta) eta = maxYmd(eta, lot.eta); else etaUnknown = true;
      }
      res.incomingQty = round4(res.shortage - left);
      res.incomingCovered = left <= EPS;
      res.eta = etaUnknown ? null : eta;
      res.etaUnknown = etaUnknown;
    }
  }

  // ── Labels (PKT): per order, from the label's own purchase order ──
  // arrived: every PO line of this order and code has arrived (tracking arrival date or done, or the PO document is closed).
  // waiting: a PO line has not arrived and is not overdue; overdue: every pending PO line has an expected date before today
  // (covers nothing, same rule as findings); noPo: no PO line for this order and code (not verified, never "short").
  // Quantities are not compared: a label PO is raised per order.
  const labelPoByOrdCode = new Map();
  for (const po of input.pkLabelPos || []) {
    const key = `${po.ordNo}|${po.code}`;
    if (!labelPoByOrdCode.has(key)) labelPoByOrdCode.set(key, []);
    labelPoByOrdCode.get(key).push(po);
  }
  for (const line of queue) {
    for (const [key, ln] of line.labelNeeds) {
      const p = parts.get(key);
      const need = ln.need;
      p.openNeed = round4(p.openNeed + need);
      p.lineCount++;
      const pos = labelPoByOrdCode.get(`${line.ordNo}|${ln.code}`) || [];
      const pending = pos.filter(po => !po.arrived);
      if (pos.length === 0 && IN_HOUSE_LABELS.has(ln.code.toUpperCase())) {
        p.inHouseLines++;
        p.allocated = round4(p.allocated + need);
        line.labelResults.push({ key, need, allocated: need, shortage: 0, unverified: false, viaPo: true, inHouse: true, arrived: null, poDoc: null });
      } else if (pos.length === 0) {
        p.noPoLines++;
        line.labelResults.push({ key, need, allocated: 0, shortage: 0, unverified: true, reason: 'noPo', viaPo: true });
      } else if (pending.length === 0) {
        p.allocated = round4(p.allocated + need);
        const arrived = pos.reduce((m, po) => maxYmd(m, po.arrivedDate), null);
        line.labelResults.push({ key, need, allocated: need, shortage: 0, unverified: false, viaPo: true, arrived, poDoc: pos[0].docNo });
      } else if (pending.every(po => po.eta && po.eta < today)) {
        const overdueEta = pending.reduce((m, po) => (!m || po.eta < m ? po.eta : m), null);
        p.shortage = round4(p.shortage + need);
        p.incomingOverdue = round4(p.incomingOverdue + need);
        if (!p.overdueEta || overdueEta < p.overdueEta) p.overdueEta = overdueEta;
        line.labelResults.push({ key, need, allocated: 0, shortage: need, unverified: false, viaPo: true, incomingQty: 0, incomingCovered: false, eta: null, overduePoQty: need, overduePoEta: overdueEta, poDoc: pending[0].docNo });
      } else {
        const etaUnknown = pending.some(po => !po.eta);
        const eta = etaUnknown ? null : pending.reduce((m, po) => maxYmd(m, po.eta), null);
        p.shortage = round4(p.shortage + need);
        p.incomingOpen = round4(p.incomingOpen + need);
        p.incomingUsed = round4(p.incomingUsed + need);
        if (eta && (!p.labelNextEta || eta < p.labelNextEta)) p.labelNextEta = eta;
        line.labelResults.push({ key, need, allocated: 0, shortage: need, unverified: false, viaPo: true, incomingQty: need, incomingCovered: true, eta, etaUnknown, overduePoQty: 0, overduePoEta: null, poDoc: pending[0].docNo });
      }
    }
  }

  // ── Buckets ──
  const out = [];
  const bucketCounts = Object.fromEntries(BUCKETS.map(b => [b, 0]));
  // An overdue line from before the chosen range is shown only when the line itself has a recipe.
  const shown = l => l.inRange && !(l.overdueExtra && !l.hasRecipe);
  for (const line of [...lines.values()].filter(shown).sort(compareByDue)) {
    const allResults = line.results.concat(line.labelResults);
    const shortRes = allResults.filter(r => r.shortage > EPS);
    let readyDate = null;
    if (!line.isDone && line.hasRecipe) {
      if (shortRes.length === 0) readyDate = today;
      else if (shortRes.every(r => r.incomingCovered && r.eta)) readyDate = maxYmd(today, shortRes.reduce((m, r) => maxYmd(m, r.eta), null));
    }
    const daysLeft = line.due ? dayDiff(line.due, today) : null;
    const nearDue = daysLeft != null && daysLeft <= nearDueDays;

    let bucket;
    if (line.isDone) bucket = 'done';
    else if (!line.hasRecipe) bucket = 'noRecipe';
    else if (shortRes.length === 0) bucket = nearDue ? 'readyDueSoon' : 'readyLater';
    else {
      const inTime = readyDate && line.due && readyDate <= line.due;
      bucket = nearDue && !inTime ? 'shortDueSoon' : 'shortWaiting';
    }
    bucketCounts[bucket]++;

    out.push({
      ordNo: line.ordNo,
      ordLineNo: line.ordLineNo,
      itemNo: line.itemNo,
      custCode: line.custCode,
      shipTo: line.shipTo,
      custItem: line.custItem,
      custItemExact: line.custItemExact,
      proFac: line.proFac,
      itemQty: line.itemQty,
      finishQty: line.finishQty,
      due: line.due, // the date the page decides on (factory or customer, by dateBasis)
      factoryDue: line.factoryDue,
      custDue: line.custDue,
      fidDueDate: line.fidDueDate,
      daysLeft,
      overdue: daysLeft != null && daysLeft < 0,
      bucket,
      started: line.started,
      finished: line.finished,
      hasRecipe: line.hasRecipe,
      hasPackaging: line.hasPackaging,
      readyDate,
      shortParts: shortRes.length,
      unverifiedParts: allResults.filter(r => r.unverified).length,
      parts: allResults.map(r => {
        const p = parts.get(r.key);
        return {
          kind: p.kind, code: p.code, desc: p.desc, unit: p.unit,
          need: r.need, allocated: r.allocated, shortage: r.shortage,
          incomingQty: r.incomingQty || 0, incomingCovered: !!r.incomingCovered, eta: r.eta || null,
          // a label's overdue PO belongs to this order; a finding's overdue POs are the part's
          overduePoQty: r.viaPo ? (r.overduePoQty || 0) : (r.shortage > EPS ? p.incomingOverdue : 0),
          overduePoEta: r.viaPo ? (r.overduePoEta || null) : (r.shortage > EPS ? p.overdueEta : null),
          unverified: r.unverified, baselineReason: r.reason || p.baselineReason,
          viaPo: !!r.viaPo, inHouse: !!r.inHouse, arrived: r.arrived || null, poDoc: r.poDoc || null,
        };
      }),
    });
  }

  const partList = [...parts.values()]
    .filter(p => p.openNeed > EPS)
    .map(p => ({
      kind: p.kind, code: p.code, desc: p.desc, unit: p.unit,
      balance: p.balance, noBaseline: p.noBaseline, baselineReason: p.baselineReason, inLedger: p.inLedger,
      openNeed: p.openNeed, allocated: p.allocated, shortage: p.shortage,
      incomingOpen: p.incomingOpen, incomingUsed: p.incomingUsed,
      incomingOverdue: p.incomingOverdue, overdueEta: p.overdueEta,
      nextEta: p.viaPo ? p.labelNextEta : ((p.lots.find(l => l.eta) || {}).eta || null),
      lineCount: p.lineCount,
      viaPo: p.viaPo, noPoLines: p.noPoLines, inHouseLines: p.inHouseLines,
    }))
    .sort((a, b) => (b.shortage - a.shortage) || a.kind.localeCompare(b.kind) || a.code.localeCompare(b.code));

  return {
    summary: {
      lines: out.length,
      buckets: bucketCounts,
      noBaselinePartsInUse: partList.filter(p => p.noBaseline).length,
      noBaselinePartsAll: [...parts.values()].filter(p => p.noBaseline).length,
      partsShort: partList.filter(p => p.shortage > EPS).length,
    },
    lines: out,
    parts: partList,
  };
}

module.exports = { buildMaterialForecast, BUCKETS };
