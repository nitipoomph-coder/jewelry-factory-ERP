/**
 * Job: Approve Date mail (two rounds a day, set in config/autoJobs.json -> jobs.approveDate.times, e.g. ["12:30", "18:30"]).
 *
 * Lists the orders Sales has approved that the mail has not carried yet (no time window: see jobs/approveLedger.js and
 * services/approveOrdersService.js), with a Total row and one row per customer (orders, pieces, USD, EUR, silver weight; USD and EUR are never mixed or converted),
 * and emails it to jobs.approveDate (to / cc / bcc). Subject "SSA_Daily Order Approve <date>" (SUBJECT_PREFIX, no "FW:"); the body is short:
 * one table: title band, a Total row, then one row per customer (Order, Quantity, Amount $, Amount EUR, Silver Weight (g)). No order numbers in the mail.
 * Data boundary: database SELECT on OrdRecHD and OrdRecDT only + email. This job never writes to the database. The only thing it writes is
 * the ledger file data/approve-date-ledger.json (order numbers already mailed), after a real mail was accepted; a test mail writes nothing.
 * Customers appear by code only. Saturday and Sunday are skipped (Monday to Friday only).
 * A scheduled round with no new orders still sends a short notice (big red line "no new orders") so everybody knows the check ran; jobs.approveDate.sendWhenEmpty: false turns that off.
 * A test mail (test: true) is the same mail as the real one, sent only to the test address (jobConfig.recipientsFor), and writes no ledger.
 * Colours and fonts: jobs/mailTheme.js (REPORT).
 * Excel: the file (jobs/approveExcel.js, one sheet "Order" with the order numbers only) is attached to a mail with orders only when jobs.approveDate.attachExcel is true
 * (off by default, decided 2026-12-23: not yet). The Run now panel downloads the same file for the orders waiting now (excel()) whatever that switch says.
 * If the file cannot be built the mail still goes out without it.
 * Run now (a manual send): manualRunEndsRound (bottom) lets the scheduler share its lock with the press and end the open round after a press that mailed orders,
 * so the round that follows does not send a "No orders received" notice for the same orders.
 */
const { readSalesApprovedOrders, summarize, DEFAULT_EXCLUDE_FROM_TOTALS, DEFAULT_EXCLUDE_FROM_QTY, DEFAULT_SKIP_SALES_APPROVERS } = require('../services/approveOrdersService');
const { readJobConfig: readConfigBlock, recipientsFor } = require('./jobConfig');
const { thaiNow, formatDayLong, clock12 } = require('./thaiTime');
const { money, whole, esc } = require('./mailFormat');
const { REPORT, FOOTER_TEXT, reportMail, titleBand, previewPage } = require('./mailTheme');
const { sendJobMail } = require('./sendJobMail');
const { buildExcel } = require('./approveExcel');
const { attachmentNameOf, toAttachment } = require('./excelFormat');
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

// Start of the subject. The mail adds the date ("10 December 2026") after it.
const SUBJECT_PREFIX = 'SSA_Daily Order Approve';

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
  return `<td width="${COLS[col]}" align="${align}" style="padding:10px 14px;background:${REPORT.HEADER_ROW_BG};border-bottom:1px solid ${REPORT.BORDER};${first ? '' : `border-left:1px solid ${REPORT.BORDER};`}font-size:14px;font-weight:bold;color:${REPORT.TEXT};text-align:${align};white-space:nowrap;">${text}</td>`;
}

// A value: number blue and bold. Order, Quantity and Silver show the number only (the column heading says what it is; the words Order and PCS were removed 2026-12-22).
// The currency sign ($, €) sits at the left edge of the cell and the number at the right edge, so the signs line up in a column (decided 2026-12-22):
// a small inner table with two cells, which Outlook draws correctly. big = the Total row
const shown = (c) => [c.prefix, c.value, c.unit].filter(Boolean).join(' ');
function valueCell(c, big, align = 'right') {
  const base = `padding:${big ? '14px' : '10px'} 14px;border-bottom:${big ? `2px solid ${REPORT.BORDER}` : `1px solid ${REPORT.ROW_RULE}`};${big ? `background:${REPORT.TOTAL_ROW_BG};` : ''}text-align:${align};white-space:nowrap;border-left:1px solid ${REPORT.BORDER};`;
  if (!c) return `<td align="${align}" style="${base}">&nbsp;</td>`;
  const num = `<span style="font-size:${big ? 20 : 15}px;font-weight:bold;color:${REPORT.NUMBER};">${c.value}</span>${c.unit ? ` ${c.unit}` : ''}`;
  if (c.prefix) {
    const sign = `font-size:${big ? 16 : 15}px;color:${REPORT.TEXT};white-space:nowrap;padding:0;`;
    return `<td align="right" style="${base}font-size:${big ? 16 : 15}px;color:${REPORT.TEXT};"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;"><tr><td align="left" style="${sign}text-align:left;">${c.prefix}</td><td align="right" style="${sign}text-align:right;">${num}</td></tr></table></td>`;
  }
  return `<td align="${align}" style="${base}font-size:${big ? 16 : 15}px;color:${REPORT.TEXT};">${num}</td>`;
}

function labelCell(text, big) {
  const base = `padding:${big ? '14px' : '10px'} 14px;border-bottom:${big ? `2px solid ${REPORT.BORDER}` : `1px solid ${REPORT.ROW_RULE}`};${big ? `background:${REPORT.TOTAL_ROW_BG};` : ''}text-align:left;white-space:nowrap;`;
  return `<td align="left" style="${base}font-size:${big ? 20 : 16}px;font-weight:bold;color:${REPORT.HEADING};">${esc(text)}</td>`;
}

/**
 * @param {{ dateThai: string, roundLabel: string, roundTime?: string, orders: object[], summary: object }} data
 *   roundTime ('HH:MM', Thai time) is shown after the round name in the heading, e.g. (รอบเช้า 12:00 PM)
 * @returns {{ subject: string, html: string, text: string, attachmentName: string }}
 *   attachmentName: the name of the Excel file that goes with the mail (the file itself comes from excelFor).
 *   The mail is one table: a Total row, then one row per customer (Order, Quantity, Amount $, Amount EUR, Silver Weight). No order numbers.
 */
function buildEmail({ dateThai, roundLabel, roundTime, orders, summary }) {
  const day = formatDayLong(dateThai);
  const subject = `${SUBJECT_PREFIX} ${day}`;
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
    ? [`<tr><td colspan="6" align="center" style="padding:34px 16px 30px 16px;text-align:center;"><div style="font-size:32px;font-weight:bold;line-height:1.3;color:${REPORT.ALERT};">${noOrdersLine}</div><div style="padding-top:8px;font-size:22px;font-weight:bold;color:${REPORT.TEXT};">${noOrdersThai}</div></td></tr>`]
    : [
      `<tr>${headerCell('&nbsp;', 'left', 0)}${headerCell('Order', 'center', 1)}${headerCell('Quantity', 'center', 2)}${headerCell('Amount $', 'right', 3)}${headerCell('Amount €', 'right', 4)}${headerCell('Silver Weight (g)', 'right', 5)}</tr>`,
      `<tr>${labelCell('Total', true)}${summaryRows.map(([, value, unit, prefix], i) => valueCell({ value, unit, prefix }, true, i <= 1 ? 'center' : 'right')).join('')}</tr>`,
      ...groups.map((g) => `<tr>${labelCell(g.code, false)}${customerCells(g).map((c, i) => valueCell(c, false, i <= 1 ? 'center' : 'right')).join('')}</tr>`),
    ];

  const html = reportMail([
    `<table role="presentation" width="${TABLE_WIDTH}" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;table-layout:fixed;width:${TABLE_WIDTH}px;border:1px solid ${REPORT.BORDER};">`,
    `<colgroup>${COLS.map((w) => `<col width="${w}" />`).join('')}</colgroup>`,
    titleBand(heading, 6),
    ...middle,
    '</table>',
  ]);

  const customerLines = groups.map((g) => `${g.code}  ${customerCells(g).filter(Boolean).map((c) => `${c.name} ${shown(c)}`).join(', ')}`);
  const text = (empty ? [heading, '', noOrdersLine, noOrdersThai, '', FOOTER_TEXT] : [
    heading,
    '',
    ...summaryRows.map(([name, value, unit, prefix]) => `${name} ${shown({ value, unit, prefix })}`),
    '',
    'Customers',
    ...customerLines,
    '',
    FOOTER_TEXT,
  ]).join('\n');

  return { subject, html, text, attachmentName: attachmentNameOf(subject) };
}

/** The Excel file of a mail (the order numbers of the mail): { filename, content, contentType } as sendMail takes it. */
async function excelFor({ email, orders }) {
  return toAttachment(email.attachmentName, await buildExcel({ orders }));
}

function configFor(jobConfig) {
  const exclude = jobConfig && Array.isArray(jobConfig.excludeFromTotals) ? jobConfig.excludeFromTotals : DEFAULT_EXCLUDE_FROM_TOTALS;
  const excludeQty = jobConfig && Array.isArray(jobConfig.excludeFromQty) ? jobConfig.excludeFromQty : DEFAULT_EXCLUDE_FROM_QTY;
  const skipApprovers = jobConfig && Array.isArray(jobConfig.skipSalesApprovers) ? jobConfig.skipSalesApprovers : DEFAULT_SKIP_SALES_APPROVERS;
  return { exclude, excludeQty, skipApprovers, sendWhenEmpty: !(jobConfig && jobConfig.sendWhenEmpty === false) };
}

// The block of jobs.approveDate in the config (undefined when the owner has not added it yet)
const readJobConfig = () => readConfigBlock(id);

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
 *   test: the same mail, only to overrides.to (the test address).
 * @returns {Promise<{ status: 'ok'|'skipped'|'dry-run', message: string, email?: object, recipientLists: object, recipientResults?: object[], data?: object }>}
 *   Throws when the run failed and may be retried.
 */
async function run({ jobConfig, allowedDomains, dateThai, report = () => {}, test = false, dryRun = false, overrides = {}, mode = 'schedule', round, ledgerPath }) {
  const recipientLists = recipientsFor({ jobConfig, overrides, test, allowedDomains });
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

  const email = buildEmail({ dateThai, roundLabel: info.roundLabel, roundTime: info.roundTime, orders, summary });
  if (dryRun) {
    return { status: 'dry-run', message: `${summary.orders} order(s) (not sent)`, email, recipientLists, data };
  }

  // The Excel file goes with a mail that has orders when attachExcel is on (off by default). A problem with the file must not stop the mail: it goes out without it and the message says so.
  let excelNote = '';
  if (orders.length && jobConfig && jobConfig.attachExcel === true) {
    try {
      email.attachments = [await excelFor({ email, orders })];
    } catch (err) {
      excelNote = ' | Excel file not attached';
      console.error(`❌ [AUTO JOBS] approve date Excel file not built, the mail goes without it: ${err.message}`);
    }
  }

  // Throws when nothing was accepted (safe to retry); once any address accepted, the mail is out and is never sent again
  const sent = await sendJobMail({ lists: recipientLists, email, fromName: jobConfig.fromName, report });

  // The mail is out: remember its orders so no later round sends them again. A failure here must never throw (a retry would send the mail twice).
  if (real) {
    try {
      writeLedger(markMailed(readLedger(ledgerPath), orders.map((o) => o.orderNo), dateThai), ledgerPath);
    } catch (err) {
      console.error(`❌ [AUTO JOBS] approve date ledger not saved, the next round may repeat these orders: ${err.message}`);
    }
  }

  const { recipientResults } = sent;
  const warning = `${sent.warning}${excelNote}`;
  return {
    status: 'ok',
    message: !orders.length ? `${info.roundLabel}: no new orders, notice sent to ${sent.acceptedCount} address(es)${warning}` : `${info.roundLabel}: ${summary.orders} order(s), ${whole(summary.qty)} pcs, $${money(summary.usd)}${hasEur(summary) ? ` and €${money(summary.eur)}` : ''} sent to ${sent.acceptedCount} address(es)${warning}`,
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

/**
 * The Excel file of the orders waiting now (Run now panel, Download Excel). Read only; nothing is sent or saved.
 * @returns {Promise<{ filename: string, content: Buffer, orderCount: number }>} throws an Error with `noOrders = true` when nothing is waiting
 */
async function excel() {
  const jobConfig = readJobConfig();
  const now = thaiNow();
  const cfg = configFor(jobConfig);
  const found = await readNewOrders({ dateThai: now.date, ledger: readLedger(), skipApprovers: cfg.skipApprovers });
  if (!found.orders.length) throw Object.assign(new Error('No new orders waiting, nothing to download'), { noOrders: true });
  const summary = summarize(found.orders, cfg.exclude, cfg.excludeQty);
  const email = buildEmail({ dateThai: now.date, roundLabel: roundName(now.hhmm), roundTime: now.hhmm, orders: found.orders, summary });
  const file = await excelFor({ email, orders: found.orders });
  return { filename: file.filename, content: file.content, orderCount: found.orders.length };
}

/** The mail as it would be sent now (Preview button). Read only; no recipients needed; nothing is sent or saved. */
async function preview() {
  const jobConfig = readJobConfig();
  const now = thaiNow();
  const cfg = configFor(jobConfig);
  const found = await readNewOrders({ dateThai: now.date, ledger: readLedger(), skipApprovers: cfg.skipApprovers });
  const summary = summarize(found.orders, cfg.exclude, cfg.excludeQty);
  const email = buildEmail({ dateThai: now.date, roundLabel: roundName(now.hhmm), roundTime: now.hhmm, orders: found.orders, summary });
  return { subject: email.subject, html: previewPage(email.subject, email.html), nowThai: now.hhmm, chartCount: 0, orderCount: found.orders.length };
}

/**
 * Does this manual run (the Run now button) end the round that is open now? Asked by the scheduler after the run (jobs/scheduler.js, runManual).
 * Yes only when the press mailed real orders and the mail server accepted the mail. Those orders are in the ledger then, so the scheduled round
 * of that time would find nothing and send the "No orders received" notice: the readers would get a second mail for the same round.
 * A press with no orders waiting is skipped and a failed press throws, so neither ends a round. Having this function also makes the
 * scheduler share its lock with the press (no two sends at the same moment).
 * @param {{ action: 'mail'|'save'|'both', result: object }} ctx
 * @returns {boolean}
 */
function manualRunEndsRound({ action, result }) {
  if (action === 'save' || !result || result.status !== 'ok') return false;
  const summary = result.data && result.data.summary;
  if (!summary || !(summary.orders > 0)) return false;
  return Array.isArray(result.recipientResults) && result.recipientResults.some((r) => r.result === 'accepted');
}

module.exports = { id, label, steps, run, manualRunEndsRound, buildEmail, excelFor, clock12, peek, preview, excel, SUBJECT_PREFIX };
