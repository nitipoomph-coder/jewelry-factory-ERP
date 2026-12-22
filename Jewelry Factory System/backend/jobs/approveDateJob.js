/**
 * Job: Approve Date mail (two rounds a day, set in config/autoJobs.json -> jobs.approveDate.times, e.g. ["12:20", "18:30"]).
 *
 * Lists the orders Sales has approved that the mail has not carried yet (no time window: see jobs/approveLedger.js and
 * services/approveOrdersService.js), with a Total row and one row per customer (orders, pieces, USD, EUR, silver weight; USD and EUR are never mixed or converted),
 * and emails it to jobs.approveDate (to / cc / bcc). Same subject as the legacy mail "SSA_PO_01_Order Approve Daily"; the body is short:
 * one table: title band, a Total row, then one row per customer (Order, Quantity, Amount $, Amount EUR, Silver Weight (g)). No order numbers in the mail.
 * Data boundary: database SELECT on OrdRecHD and OrdRecDT only + email. This job never writes to the database. The only thing it writes is
 * the ledger file data/approve-date-ledger.json (order numbers already mailed), after a real mail was accepted; a test mail writes nothing.
 * Customers appear by code only. Saturday and Sunday are skipped (Monday to Friday only).
 * A scheduled round with no new orders still sends a short notice (big red line "no new orders") so everybody knows the check ran; jobs.approveDate.sendWhenEmpty: false turns that off.
 */
const { sendMail } = require('../services/mailService');
const { readSalesApprovedOrders, summarize, DEFAULT_EXCLUDE_FROM_TOTALS, DEFAULT_EXCLUDE_FROM_QTY, DEFAULT_SKIP_SALES_APPROVERS } = require('../services/approveOrdersService');
const { loadConfig, resolveRecipients } = require('./jobConfig');
const { thaiClock } = require('./thaiTime');
const { roundName, isWeekend } = require('./approveWindow');
const { readLedger, writeLedger, ensureStarted, sinceDate, pickNew, markMailed } = require('./approveLedger');

const id = 'approveDate';
const label = 'Approve Date Mail';
// Steps shown on the Auto Jobs page after the automatic "Scheduled time" step
const steps = [
  { key: 'read', label: 'Read orders' },
  { key: 'send', label: 'Send mail' },
  { key: 'accepted', label: 'Mail server accepted' },
];

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const SUBJECT_BASE = 'FW: SSA_PO_01_Order Approve Daily';

// "2026-12-10" -> "10 December 2026"
function formatDay(dateThai) {
  const [year, month, day] = dateThai.split('-');
  return `${Number(day)} ${MONTHS[Number(month) - 1]} ${year}`;
}

function money(value) {
  return value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function whole(value) {
  return value.toLocaleString('en-US', { maximumFractionDigits: 0 });
}

// "18:00" -> "06:00 PM", "12:00" -> "12:00 PM" (noon), "00:30" -> "12:30 AM"
function clock12(hhmm) {
  const [h, m] = String(hhmm).split(':').map(Number);
  return `${String(h % 12 === 0 ? 12 : h % 12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

function esc(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const FONT = "font-family:Calibri,Tahoma,Arial,sans-serif;";
const NAVY = '#1f3864';
const BLUE = '#2f5597';
const HEAD = '#d3e0f2'; // the Total row
const HEADROW = '#eef1f6'; // the column heading row, lighter than the Total row
const LINE = '#d0d7e2';
const INK = '#1f2933'; // dark text for labels
const MUTE = '#4f5b69'; // secondary text, dark enough to read on white
const ROWLINE = '#e6ebf2'; // hairline between order rows
const VALUE = '#0b5cad'; // numbers: a clear blue that stands out from the dark grey labels
const ALERT = '#c00000'; // the "no new orders" line: red like the legacy mail, dark enough to read on white

function isExcluded(orderNo, prefixes) {
  const no = String(orderNo).toUpperCase();
  return (prefixes || []).some((p) => no.startsWith(p));
}

// One row per customer, largest Amount $ first (decided 2026-12-22); customers with no $ order follow, largest Amount EUR first,
// then customers where nothing was counted (all BBT); a tie goes by customer code A-Z. `count` counts every order (as Total Order does); an excluded-prefix order (BBT) adds
// nothing else; a qty-excluded order (BBP) adds amount and silver but no pieces. counted / qtyN / usdN / eurN tell a real 0 from "nothing counted".
function groupByCustomer(orders, prefixes, qtyPrefixes) {
  const groups = new Map();
  for (const o of orders) {
    if (!groups.has(o.customer)) groups.set(o.customer, { code: o.customer, count: 0, counted: 0, qtyN: 0, qty: 0, usd: 0, eur: 0, usdN: 0, eurN: 0, silverG: 0 });
    const g = groups.get(o.customer);
    g.count += 1;
    if (isExcluded(o.orderNo, prefixes)) continue;
    g.counted += 1;
    if (!isExcluded(o.orderNo, qtyPrefixes)) { g.qty += o.qty || 0; g.qtyN += 1; }
    if (o.currency === 'EUR') { g.eur += o.amountOrder || 0; g.eurN += 1; } else { g.usd += o.amountUsd || 0; g.usdN += 1; }
    g.silverG += o.silverG || 0;
  }
  const cents = (x) => Math.round(x * 100);
  const tier = (g) => (g.usdN ? 0 : g.eurN ? 1 : 2);
  return [...groups.values()].sort((a, b) => (
    tier(a) - tier(b)
    || (tier(a) === 0 ? cents(b.usd) - cents(a.usd) : tier(a) === 1 ? cents(b.eur) - cents(a.eur) : 0)
    || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0)
  ));
}

const hasEur = (summary) => (summary.eurOrders || 0) > 0 || (summary.eur || 0) > 0;

// The cells of one customer row: [Order, Quantity, Amount $, Amount EUR, Silver Weight]. null = blank (this customer has no order in that currency),
// Also blank when nothing was counted (all its orders are BBT, or BBP for the quantity; decided 2026-12-22, no dash).
// A EUR-only customer leaves the $ cell blank, a USD-only customer leaves the EUR cell blank.
function customerCells(g) {
  return [
    { name: 'Total Order', value: whole(g.count) },
    g.qtyN ? { name: 'Total Quantity', value: whole(g.qty) } : null,
    g.usdN ? { name: 'Total Amount', value: money(g.usd), prefix: '$' } : null,
    g.eurN ? { name: 'Total Amount', value: money(g.eur), prefix: '€' } : null,
    g.counted ? { name: 'Total Silver Weight (g)', value: money(g.silverG) } : null,
  ];
}

// The table is a fixed 710px wide (not the whole window), left aligned (decided 2026-12-22). Column widths: customer, Order and Quantity (narrow, centered), then Amount $, Amount EUR, Silver
const TABLE_WIDTH = 710;
const COLS = [90, 70, 100, 150, 150, 150];

function headerCell(text, align, col) {
  const first = col === 0;
  return `<td width="${COLS[col]}" align="${align}" style="padding:10px 14px;background:${HEADROW};border-bottom:1px solid ${LINE};${first ? '' : `border-left:1px solid ${LINE};`}font-size:14px;font-weight:bold;color:${INK};text-align:${align};white-space:nowrap;">${text}</td>`;
}

// A value: number blue and bold. Order, Quantity and Silver show the number only (the column heading says what it is; the words Order and PCS were removed 2026-12-22).
// The currency sign ($, €) sits at the left edge of the cell and the number at the right edge, so the signs line up in a column (decided 2026-12-22):
// a small inner table with two cells, which Outlook draws correctly. big = the Total row
const shown = (c) => [c.prefix, c.value, c.unit].filter(Boolean).join(' ');
function valueCell(c, big, align = 'right') {
  const base = `padding:${big ? '14px' : '10px'} 14px;border-bottom:${big ? `2px solid ${LINE}` : `1px solid ${ROWLINE}`};${big ? `background:${HEAD};` : ''}text-align:${align};white-space:nowrap;border-left:1px solid ${LINE};`;
  if (!c) return `<td align="${align}" style="${base}">&nbsp;</td>`;
  const num = `<span style="font-size:${big ? 20 : 15}px;font-weight:bold;color:${VALUE};">${c.value}</span>${c.unit ? ` ${c.unit}` : ''}`;
  if (c.prefix) {
    const sign = `font-size:${big ? 16 : 15}px;color:${INK};white-space:nowrap;padding:0;`;
    return `<td align="right" style="${base}font-size:${big ? 16 : 15}px;color:${INK};"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;"><tr><td align="left" style="${sign}text-align:left;">${c.prefix}</td><td align="right" style="${sign}text-align:right;">${num}</td></tr></table></td>`;
  }
  return `<td align="${align}" style="${base}font-size:${big ? 16 : 15}px;color:${INK};">${num}</td>`;
}

function labelCell(text, big) {
  const base = `padding:${big ? '14px' : '10px'} 14px;border-bottom:${big ? `2px solid ${LINE}` : `1px solid ${ROWLINE}`};${big ? `background:${HEAD};` : ''}text-align:left;white-space:nowrap;`;
  return `<td align="left" style="${base}font-size:${big ? 20 : 16}px;font-weight:bold;color:${NAVY};">${esc(text)}</td>`;
}

/**
 * @param {{ dateThai: string, roundLabel: string, roundTime?: string, orders: object[], summary: object }} data
 *   roundTime ('HH:MM', Thai time) is shown after the round name in the heading, e.g. (รอบเช้า 12:00 PM)
 * @returns {{ subject: string, html: string, text: string }}
 *   The mail is one table: a Total row, then one row per customer (Order, Quantity, Amount $, Amount EUR, Silver Weight). No order numbers.
 */
function buildEmail({ dateThai, roundLabel, roundTime, orders, summary }, { test = false } = {}) {
  const day = formatDay(dateThai);
  const subject = `${test ? '[TEST] ' : ''}${SUBJECT_BASE} ${day}`;
  const heading = `ออเดอร์ Approve Date ${day} (${roundTime ? `${roundLabel} ${clock12(roundTime)}` : roundLabel})`;
  const prefixes = summary.excludedPrefixes || [];
  const qtyPrefixes = summary.qtyExcludedPrefixes || [];
  const summaryRows = [
    ['Total Order :', whole(summary.orders), ''],
    ['Total Quantity :', whole(summary.qty), ''],
    ['Total Amount :', money(summary.usd), '', '$'],
    ['Total Amount :', money(summary.eur), '', '€'],
    ['Total Silver Weight (g) :', money(summary.silverG || 0), ''],
  ];
  const groups = groupByCustomer(orders, prefixes, qtyPrefixes);
  const empty = !orders.length;
  const noOrdersLine = 'No orders received';
  const noOrdersThai = 'ไม่มีออเดอร์เข้า';
  const middle = empty
    ? [`<tr><td colspan="6" align="center" style="padding:34px 16px 30px 16px;text-align:center;"><div style="font-size:32px;font-weight:bold;line-height:1.3;color:${ALERT};">${noOrdersLine}</div><div style="padding-top:8px;font-size:22px;font-weight:bold;color:${INK};">${noOrdersThai}</div></td></tr>`]
    : [
      `<tr>${headerCell('&nbsp;', 'left', 0)}${headerCell('Order', 'center', 1)}${headerCell('Quantity', 'center', 2)}${headerCell('Amount $', 'right', 3)}${headerCell('Amount €', 'right', 4)}${headerCell('Silver Weight (g)', 'right', 5)}</tr>`,
      `<tr>${labelCell('Total', true)}${summaryRows.map(([, value, unit, prefix], i) => valueCell({ value, unit, prefix }, true, i <= 1 ? 'center' : 'right')).join('')}</tr>`,
      ...groups.map((g) => `<tr>${labelCell(g.code, false)}${customerCells(g).map((c, i) => valueCell(c, false, i <= 1 ? 'center' : 'right')).join('')}</tr>`),
    ];

  const html = [
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="border-collapse:collapse;background:#ffffff;"><tr><td align="left" style="padding:16px;${FONT}color:#1f2933;">`,
    `<table role="presentation" width="${TABLE_WIDTH}" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;table-layout:fixed;width:${TABLE_WIDTH}px;border:1px solid ${LINE};">`,
    `<colgroup>${COLS.map((w) => `<col width="${w}" />`).join('')}</colgroup>`,
    `<tr><td colspan="6" bgcolor="${NAVY}" style="padding:14px 16px;background:${NAVY};font-size:20px;font-weight:bold;line-height:1.3;color:#ffffff;">${esc(heading)}</td></tr>`,
    ...middle,
    '</table>',
    `<p style="margin:12px 0 0 0;font-size:11px;color:${MUTE};">Sent automatically, please do not reply</p>`,
    '</td></tr></table>',
  ].join('\n');

  const customerLines = groups.map((g) => `${g.code}  ${customerCells(g).filter(Boolean).map((c) => `${c.name} ${shown(c)}`).join(', ')}`);
  const text = (empty ? [heading, '', noOrdersLine, noOrdersThai, '', 'Sent automatically, please do not reply'] : [
    heading,
    '',
    ...summaryRows.map(([name, value, unit, prefix]) => `${name} ${shown({ value, unit, prefix })}`),
    '',
    'Customers',
    ...customerLines,
    '',
    'Sent automatically, please do not reply',
  ]).join('\n');

  return { subject, html, text };
}

function configFor(jobConfig) {
  const exclude = jobConfig && Array.isArray(jobConfig.excludeFromTotals) ? jobConfig.excludeFromTotals : DEFAULT_EXCLUDE_FROM_TOTALS;
  const excludeQty = jobConfig && Array.isArray(jobConfig.excludeFromQty) ? jobConfig.excludeFromQty : DEFAULT_EXCLUDE_FROM_QTY;
  const skipApprovers = jobConfig && Array.isArray(jobConfig.skipSalesApprovers) ? jobConfig.skipSalesApprovers : DEFAULT_SKIP_SALES_APPROVERS;
  return { exclude, excludeQty, skipApprovers, sendWhenEmpty: !(jobConfig && jobConfig.sendWhenEmpty === false) };
}

// The block of jobs.approveDate in the config (undefined when the owner has not added it yet)
function readJobConfig() {
  try {
    return loadConfig().jobs[id];
  } catch {
    return undefined;
  }
}

function thaiNow() {
  const now = thaiClock(new Date());
  return { ...now, hhmm: `${String(Math.floor(now.minutes / 60)).padStart(2, '0')}:${String(now.minutes % 60).padStart(2, '0')}` };
}

/** Name and time shown in the heading: a scheduled round, or "now" for Preview, test and manual runs. */
function roundInfoFor(round) {
  if (round) return { roundLabel: roundName(round.time), roundTime: round.time };
  const now = thaiNow();
  return { roundLabel: roundName(now.hhmm), roundTime: now.hhmm };
}

/**
 * The orders the next mail would hold: every order Sales approved since `since` that the ledger does not have yet.
 * @returns {Promise<{ since: string, orders: object[], alreadyMailed: number, skipped: number }>}
 */
async function readNewOrders({ dateThai, ledger, skipApprovers }) {
  const since = sinceDate(dateThai, ledger);
  const found = await readSalesApprovedOrders({ since, skipApprovers });
  const orders = pickNew(found.orders, ledger);
  return { since, orders, alreadyMailed: found.orders.length - orders.length, skipped: found.skipped };
}

/**
 * @param {{ jobConfig: object, allowedDomains: string[], dateThai: string, report?: Function, test?: boolean, dryRun?: boolean,
 *           overrides?: object, mode?: 'schedule'|'mail'|'save'|'both', round?: { time: string, index: number, count: number, times: string[] },
 *           ledgerPath?: string }} ctx
 *   round is given by the scheduler (one per slot). Without it (test route, manual button) the heading shows the time of the run.
 *   mode 'save' does nothing: this job has no database save. A real send (scheduled or manual, not a test mail or dry run) writes the ledger.
 * @returns {Promise<{ status: 'ok'|'skipped'|'dry-run', message: string, email?: object, recipientLists: object, recipientResults?: object[], data?: object }>}
 *   Throws when the run failed and may be retried.
 */
async function run({ jobConfig, allowedDomains, dateThai, report = () => {}, test = false, dryRun = false, overrides = {}, mode = 'schedule', round, ledgerPath }) {
  const recipientLists = resolveRecipients({ ...jobConfig, ...overrides }, allowedDomains);
  if (mode === 'save') return { status: 'skipped', message: 'This job has no database save', recipientLists };
  if (!round && mode === 'schedule' && !test && !dryRun) throw new Error('A scheduled run needs its round');
  if (round && isWeekend(dateThai)) return { status: 'skipped', message: `Weekend (${dateThai}), no mail on Saturday and Sunday`, recipientLists };

  const { exclude, excludeQty, sendWhenEmpty, skipApprovers } = configFor(jobConfig);
  const info = roundInfoFor(round);
  const real = !test && !dryRun; // only a real send starts and updates the ledger

  report('read', 'active');
  const ledger = real ? ensureStarted(dateThai, ledgerPath) : readLedger(ledgerPath);
  const found = await readNewOrders({ dateThai, ledger, skipApprovers }); // a throw here leaves "read" as the failed step
  const orders = found.orders;
  const summary = summarize(orders, exclude, excludeQty);
  report('read', 'done');

  const data = { summary: { ...summary, since: found.since, round: info.roundLabel, alreadyMailed: found.alreadyMailed, skippedApprovers: found.skipped } };
  // No new orders: a scheduled round sends the short notice (unless sendWhenEmpty is false); a test mail or dry run shows that layout;
  // a manual "Send mail now" has nothing to send
  const sendNotice = round ? sendWhenEmpty : (test || dryRun);
  if (!orders.length && !sendNotice) {
    return { status: 'skipped', message: `No new orders approved by Sales since ${found.since}, no mail`, recipientLists, data };
  }

  const email = buildEmail({ dateThai, roundLabel: info.roundLabel, roundTime: info.roundTime, orders, summary }, { test });
  if (dryRun) {
    return { status: 'dry-run', message: `${summary.orders} order(s) (not sent)`, email, recipientLists, data };
  }

  report('send', 'active');
  const result = await sendMail({ ...recipientLists, subject: email.subject, html: email.html, text: email.text, fromName: jobConfig.fromName });
  report('send', 'done');

  // Nothing accepted -> failure (safe to retry). Some accepted -> the mail went out, never retry (would duplicate).
  if (!result.accepted.length) {
    report('accepted', 'failed');
    throw new Error(`Mail server rejected every address: ${result.rejected.join(', ')}`);
  }
  report('accepted', 'done');

  // The mail is out: remember its orders so no later round sends them again. A failure here must never throw (a retry would send the mail twice).
  if (real) {
    try {
      writeLedger(markMailed(readLedger(ledgerPath), orders.map((o) => o.orderNo), dateThai), ledgerPath);
    } catch (err) {
      console.error(`❌ [AUTO JOBS] approve date ledger not saved, the next round may repeat these orders: ${err.message}`);
    }
  }

  const accepted = new Set(result.accepted.map((a) => a.toLowerCase()));
  const recipientResults = ['to', 'cc', 'bcc'].flatMap((field) =>
    recipientLists[field].map((address) => ({ address, field, result: accepted.has(address) ? 'accepted' : 'rejected' })));
  const warning = result.rejected.length ? ` | rejected: ${result.rejected.join(', ')}` : '';
  return {
    status: 'ok',
    message: !orders.length ? `${info.roundLabel}: no new orders, notice sent to ${result.accepted.length} address(es)${warning}` : `${info.roundLabel}: ${summary.orders} order(s), ${whole(summary.qty)} pcs, $${money(summary.usd)}${hasEur(summary) ? ` and ${money(summary.eur)} EUR` : ''} sent to ${result.accepted.length} address(es)${warning}`,
    recipientLists,
    recipientResults,
    data,
  };
}

/**
 * What the "Run now" panel shows: the orders the next mail would hold (Sales approved, not mailed yet). Read only.
 * A database problem is reported in `error`, never thrown.
 */
async function peek() {
  const jobConfig = readJobConfig();
  const now = thaiNow();
  const cfg = configFor(jobConfig);
  const ledger = readLedger();
  const result = { dateThai: now.date, nowThai: now.hhmm, since: sinceDate(now.date, ledger), roundLabel: roundName(now.hhmm), alreadyMailed: 0, skippedApprovers: 0, summary: null, orders: [], error: null };
  try {
    const found = await readNewOrders({ dateThai: now.date, ledger, skipApprovers: cfg.skipApprovers });
    result.alreadyMailed = found.alreadyMailed;
    result.skippedApprovers = found.skipped;
    result.orders = found.orders.map((o) => ({ orderNo: o.orderNo, customer: o.customer, qty: o.qty, currency: o.currency, amountOrder: o.amountOrder, amountUsd: o.amountUsd, silverG: o.silverG }));
    result.summary = summarize(found.orders, cfg.exclude, cfg.excludeQty);
  } catch (err) {
    result.error = 'Could not read the orders from the database';
    console.warn(`⚠️ [AUTO JOBS] approve date peek: ${err.message}`);
  }
  return result;
}

/** The mail as it would be sent now (Preview button). Read only; no recipients needed; nothing is sent or saved. */
async function preview() {
  const jobConfig = readJobConfig();
  const now = thaiNow();
  const cfg = configFor(jobConfig);
  const found = await readNewOrders({ dateThai: now.date, ledger: readLedger(), skipApprovers: cfg.skipApprovers });
  const summary = summarize(found.orders, cfg.exclude, cfg.excludeQty);
  const email = buildEmail({ dateThai: now.date, roundLabel: roundName(now.hhmm), roundTime: now.hhmm, orders: found.orders, summary });
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(email.subject)}</title><style>body{margin:0;padding:16px;background:#ffffff;}</style></head><body>${email.html}</body></html>`;
  return { subject: email.subject, html, nowThai: now.hhmm, chartCount: 0, orderCount: found.orders.length };
}

module.exports = { id, label, steps, run, buildEmail, clock12, peek, preview };
