/**
 * Job: Approve Date mail (two rounds a day, set in config/autoJobs.json -> jobs.approveDate.times, e.g. ["12:00", "18:00"]).
 *
 * Lists the orders Production approved since the previous round (window by OrdHD.CreateDate, see jobs/approveWindow.js),
 * with a summary strip (orders, pieces, USD, EUR only when there is a EUR order, silver weight; USD and EUR are never mixed or converted), and emails it to jobs.approveDate (to / cc / bcc). Same subject as the
 * legacy mail "SSA_PO_01_Order Approve Daily"; the body is short: a full-width report (title band, summary strip, then one band per customer with its orders 8 per row).
 * Data boundary: database SELECT on OrdHD only (services/approveOrdersService.js) + email. This job never writes to the database.
 * Customers appear by code only. Sunday is skipped. A round with no orders is skipped (no mail) unless jobs.approveDate.sendWhenEmpty is true.
 */
const { sendMail } = require('../services/mailService');
const { readApprovedOrders, summarize, DEFAULT_EXCLUDE_FROM_TOTALS, DEFAULT_EXCLUDE_FROM_QTY } = require('../services/approveOrdersService');
const { loadConfig, resolveRecipients, jobSlots } = require('./jobConfig');
const { thaiClock } = require('./thaiTime');
const { roundWindow, openWindow, roundName, isSunday } = require('./approveWindow');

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
const HEAD = '#d3e0f2'; // customer header band, deeper than the page tint
const LINE = '#d0d7e2';
const INK = '#1f2933'; // dark text for labels
const MUTE = '#4f5b69'; // secondary text, dark enough to read on white
const ROWLINE = '#e6ebf2'; // hairline between order rows
const VALUE = '#0b5cad'; // numbers: a clear blue that stands out from the dark grey labels
const PER_ROW = 8; // orders per row under a customer

function kpiCell(name, value, unit, first, width) {
  const edge = first ? '' : `border-left:1px solid ${LINE};`;
  return `<td width="${width}" valign="top" style="padding:14px 12px 16px 12px;${edge}"><div style="font-size:13px;font-weight:bold;color:${INK};">${name}</div><div style="padding-top:4px;font-size:20px;font-weight:bold;line-height:1.25;color:${VALUE};white-space:nowrap;">${value} <span style="font-size:16px;">${unit}</span></div></td>`;
}

function isExcluded(orderNo, prefixes) {
  const no = String(orderNo).toUpperCase();
  return (prefixes || []).some((p) => no.startsWith(p));
}

// Customers in order of first appearance (orders arrive sorted by order number); excluded-prefix orders stay listed but are not counted in the customer line
function groupByCustomer(orders, prefixes, qtyPrefixes) {
  const groups = new Map();
  for (const o of orders) {
    if (!groups.has(o.customer)) groups.set(o.customer, { code: o.customer, list: [], count: 0, qty: 0, usd: 0, eur: 0, usdCount: 0, eurCount: 0, silverG: 0 });
    const g = groups.get(o.customer);
    g.list.push(o);
    if (isExcluded(o.orderNo, prefixes)) continue;
    g.count += 1;
    if (!isExcluded(o.orderNo, qtyPrefixes)) g.qty += o.qty || 0;
    if (o.currency === 'EUR') { g.eur += o.amountOrder || 0; g.eurCount += 1; } else { g.usd += o.amountUsd || 0; g.usdCount += 1; }
    g.silverG += o.silverG || 0;
  }
  return [...groups.values()];
}

// Every order shows its amount in its own currency, never converted ($ for USD orders, € for EUR orders), so a customer's rows add up to
// the customer's Total Amount of that currency; signs and units always come after the number
function orderAmount(o) {
  return o.currency === 'EUR' ? `${money(o.amountOrder)} €` : `${money(o.amountUsd)} $`;
}

// A EUR amount shows only when there is one; a customer with EUR orders only does not show a 0.00 $
function amountFields(g) {
  const fields = [];
  if (!(g.eurCount > 0 && g.usdCount === 0)) fields.push(['Total Amount', `${money(g.usd)} $`]);
  if (g.eurCount > 0) fields.push(['Total Amount', `${money(g.eur)} €`]);
  return fields;
}

const hasEur = (summary) => (summary.eurOrders || 0) > 0 || (summary.eur || 0) > 0;

// Order no on top, its amount below (easier to read than one line); a thin line closes every order (also the last one of a customer), empty cells stay blank
function orderCell(o, k) {
  const width = `${Math.floor((10000 / PER_ROW)) / 100}%`;
  if (!o) return `<td width="${width}" style="border-bottom:1px solid ${ROWLINE};">&nbsp;</td>`;
  return `<td width="${width}" valign="top" style="border-right:1px solid ${ROWLINE};padding:6px 8px;border-bottom:1px solid ${ROWLINE};font-size:12px;"><span style="white-space:nowrap;">${esc(o.orderNo)}</span><br><span style="white-space:nowrap;color:${MUTE};">${orderAmount(o)}</span></td>`;
}

// One tinted header row per customer, then its orders PER_ROW to a row (rows of the one list table, no box around each customer)
function customerBlock(g) {
  const lines = [];
  for (let i = 0; i < g.list.length; i += PER_ROW) {
    const cells = [];
    for (let k = 0; k < PER_ROW; k += 1) cells.push(orderCell(g.list[i + k], k));
    lines.push(`<tr>${cells.join('')}</tr>`);
  }
  const label = (t) => `<span style="font-size:13px;font-weight:bold;color:${INK};">${t}</span>`;
  const value = (t) => `<span style="font-size:15px;font-weight:bold;color:${VALUE};">${t}</span>`;
  const gap = '&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;';
  const fields = [['Total Order', `${g.count} Order`], ['Total Quantity', `${whole(g.qty)} PCS`], ...amountFields(g), ['Total Silver Weight', `${money(g.silverG)} g`]];
  const sub = fields.map(([name, text]) => `${label(name)} ${value(text)}`).join(gap);
  return `<tr><td colspan="${PER_ROW}" style="padding:10px 10px;background:${HEAD};border-top:1px solid ${LINE};border-bottom:1px solid ${LINE};"><span style="font-size:17px;font-weight:bold;color:${NAVY};">${esc(g.code)}</span>${gap}${sub}</td></tr>\n${lines.join('\n')}`;
}

/**
 * @param {{ dateThai: string, roundLabel: string, roundTime?: string, orders: object[], summary: object }} data
 *   roundTime ('HH:MM', Thai time) is shown after the round name in the heading, e.g. (รอบเช้า 12:00 PM)
 * @returns {{ subject: string, html: string, text: string }}
 */
function buildEmail({ dateThai, roundLabel, roundTime, orders, summary }, { test = false } = {}) {
  const day = formatDay(dateThai);
  const subject = `${test ? '[TEST] ' : ''}${SUBJECT_BASE} ${day}`;
  const heading = `ออเดอร์ Approve Date ${day} (${roundTime ? `${roundLabel} ${clock12(roundTime)}` : roundLabel})`;
  const prefixes = summary.excludedPrefixes || [];
  const qtyPrefixes = summary.qtyExcludedPrefixes || [];
  const summaryRows = [
    ['Total Order :', whole(summary.orders), 'Order'],
    ['Total Quantity :', whole(summary.qty), 'PCS'],
    ['Total Amount :', money(summary.usd), '$'],
    ['Total Amount :', money(summary.eur), '€'],
    ['Total Silver Weight :', money(summary.silverG || 0), 'g'],
  ];
  const cellWidth = `${Math.floor(10000 / summaryRows.length) / 100}%`;
  const kpiHtml = summaryRows.map(([name, value, unit], i) => kpiCell(name.replace(' :', ''), value, unit, i === 0, cellWidth)).join('');
  const groups = groupByCustomer(orders, prefixes, qtyPrefixes);
  const bodyHtml = groups.length
    ? groups.map((g) => customerBlock(g)).join('\n')
    : `<tr><td colspan="${PER_ROW}" style="padding:10px;font-size:13px;color:${MUTE};font-style:italic;">No orders in this round</td></tr>`;
  const noteLines = [];
  if (summary.leftOutOfTotals) noteLines.push(`Quantity, silver weight and amounts leave out ${summary.leftOutOfTotals} order(s) with prefix ${esc(prefixes.join(', '))}. Total Order counts every order.`);
  if (summary.leftOutOfQty) noteLines.push(`Quantity leaves out ${summary.leftOutOfQty} order(s) with prefix ${esc(qtyPrefixes.join(', '))}.`);
  const note = noteLines.length ? `<p style="margin:10px 0 0 0;font-size:11px;line-height:1.5;color:${MUTE};">${noteLines.join('<br>')}</p>` : '';

  const html = [
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="border-collapse:collapse;background:#ffffff;"><tr><td align="left" style="padding:16px;${FONT}color:#1f2933;">`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;border:1px solid ${LINE};">`,
    `<tr><td bgcolor="${NAVY}" style="padding:14px 16px;background:${NAVY};font-size:20px;font-weight:bold;line-height:1.3;color:#ffffff;">${esc(heading)}</td></tr>`,
    `<tr><td style="padding:0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;"><tr>${kpiHtml}</tr></table></td></tr>`,
    `<tr><td style="padding:0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;table-layout:fixed;">`,
    bodyHtml,
    '</table></td></tr>',
    '</table>',
    note,
    `<p style="margin:12px 0 0 0;font-size:11px;color:${MUTE};">Sent automatically, please do not reply</p>`,
    '</td></tr></table>',
  ].filter(Boolean).join('\n');

  const textBody = groups.flatMap((g) => [
    `${g.code}  Total Order ${g.count} Order, Total Quantity ${whole(g.qty)} PCS, ${amountFields(g).map(([name, text]) => `${name} ${text}`).join(', ')}, Total Silver Weight ${money(g.silverG)} g`,
    ...g.list.map((o) => `  ${o.orderNo} / ${orderAmount(o)}`),
  ]);
  const text = [
    heading,
    '',
    ...summaryRows.map(([name, value, unit]) => `${name} ${value} ${unit}`),
    '',
    'Orders ( Order No / Amount )',
    ...textBody,
    groups.length ? null : 'No orders in this round',
    summary.leftOutOfTotals ? `Left out of quantity, silver weight and amounts (prefix ${prefixes.join(', ')}). Total Order counts every order.` : null,
    summary.leftOutOfQty ? `Left out of quantity only (prefix ${qtyPrefixes.join(', ')}).` : null,
    '',
    'Sent automatically, please do not reply',
  ].filter((line) => line !== null).join('\n');

  return { subject, html, text };
}

function configFor(jobConfig) {
  const exclude = jobConfig && Array.isArray(jobConfig.excludeFromTotals) ? jobConfig.excludeFromTotals : DEFAULT_EXCLUDE_FROM_TOTALS;
  const excludeQty = jobConfig && Array.isArray(jobConfig.excludeFromQty) ? jobConfig.excludeFromQty : DEFAULT_EXCLUDE_FROM_QTY;
  return { exclude, excludeQty, sendWhenEmpty: Boolean(jobConfig && jobConfig.sendWhenEmpty) };
}

// The block of jobs.approveDate in the config (undefined when the owner has not added it yet)
function readJobConfig() {
  try {
    return loadConfig().jobs[id];
  } catch {
    return undefined;
  }
}

const DEFAULT_TIMES = ['12:00', '18:00'];

// Round times of the config, or the usual two when the block is missing or has no valid time
function roundTimes(jobConfig) {
  try {
    return jobConfig ? jobSlots(id, jobConfig)[0].times : DEFAULT_TIMES;
  } catch {
    return DEFAULT_TIMES;
  }
}

function thaiNow() {
  const now = thaiClock(new Date());
  return { ...now, seconds: new Date(Date.now() + 7 * 60 * 60 * 1000).getUTCSeconds(), hhmm: `${String(Math.floor(now.minutes / 60)).padStart(2, '0')}:${String(now.minutes % 60).padStart(2, '0')}` };
}

/** Window + label of the run: a scheduled round, or "from the last round time until now" for Preview and manual runs. */
function windowFor({ jobConfig, round, dateThai }) {
  if (round) return { ...roundWindow(dateThai, round.times, round.index), roundLabel: roundName(round.time), roundTime: round.time };
  const now = thaiNow();
  return { ...openWindow(now.date, now.minutes, roundTimes(jobConfig), now.seconds), roundLabel: roundName(now.hhmm), roundTime: now.hhmm };
}

/**
 * @param {{ jobConfig: object, allowedDomains: string[], dateThai: string, report?: Function, test?: boolean, dryRun?: boolean,
 *           overrides?: object, mode?: 'schedule'|'mail'|'save'|'both', round?: { time: string, index: number, count: number, times: string[] } }} ctx
 *   round is given by the scheduler (one per slot). Without it (test route, manual button) the window runs from the last round time until now.
 *   mode 'save' does nothing: this job has no database save.
 * @returns {Promise<{ status: 'ok'|'skipped'|'dry-run', message: string, email?: object, recipientLists: object, recipientResults?: object[], data?: object }>}
 *   Throws when the run failed and may be retried.
 */
async function run({ jobConfig, allowedDomains, dateThai, report = () => {}, test = false, dryRun = false, overrides = {}, mode = 'schedule', round }) {
  const recipientLists = resolveRecipients({ ...jobConfig, ...overrides }, allowedDomains);
  if (mode === 'save') return { status: 'skipped', message: 'This job has no database save', recipientLists };
  if (!round && mode === 'schedule' && !test && !dryRun) throw new Error('A scheduled run needs its round');
  if (round && isSunday(dateThai)) return { status: 'skipped', message: `Sunday (${dateThai}), no approvals`, recipientLists };

  const { exclude, excludeQty, sendWhenEmpty } = configFor(jobConfig);
  const window = windowFor({ jobConfig, round, dateThai });

  report('read', 'active');
  const orders = await readApprovedOrders(window); // a throw here leaves "read" as the failed step
  const summary = summarize(orders, exclude, excludeQty);
  report('read', 'done');

  const data = { summary: { ...summary, from: window.from, to: window.to, round: window.roundLabel } };
  if (!orders.length && !sendWhenEmpty) {
    return { status: 'skipped', message: `No approved orders between ${window.from} and ${window.to}, no mail`, recipientLists, data };
  }

  const email = buildEmail({ dateThai, roundLabel: window.roundLabel, roundTime: window.roundTime, orders, summary }, { test });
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

  const accepted = new Set(result.accepted.map((a) => a.toLowerCase()));
  const recipientResults = ['to', 'cc', 'bcc'].flatMap((field) =>
    recipientLists[field].map((address) => ({ address, field, result: accepted.has(address) ? 'accepted' : 'rejected' })));
  const warning = result.rejected.length ? ` | rejected: ${result.rejected.join(', ')}` : '';
  return {
    status: 'ok',
    message: `${window.roundLabel}: ${summary.orders} order(s), ${whole(summary.qty)} pcs, $${money(summary.usd)}${hasEur(summary) ? ` and ${money(summary.eur)} EUR` : ''} sent to ${result.accepted.length} address(es)${warning}`,
    recipientLists,
    recipientResults,
    data,
  };
}

/**
 * What the "Run now" panel shows: the orders the next manual mail would hold (last round time until now). Read only.
 * A database problem is reported in `error`, never thrown.
 */
async function peek() {
  const jobConfig = readJobConfig();
  const now = thaiNow();
  const window = windowFor({ jobConfig, dateThai: now.date });
  const result = { dateThai: now.date, nowThai: now.hhmm, window: { from: window.from, to: window.to }, roundLabel: window.roundLabel, summary: null, orders: [], error: null };
  try {
    const orders = await readApprovedOrders(window);
    result.orders = orders.map((o) => ({ orderNo: o.orderNo, customer: o.customer, qty: o.qty, currency: o.currency, amountOrder: o.amountOrder, amountUsd: o.amountUsd, silverG: o.silverG }));
    result.summary = summarize(orders, configFor(jobConfig).exclude, configFor(jobConfig).excludeQty);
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
  const window = windowFor({ jobConfig, dateThai: now.date });
  const orders = await readApprovedOrders(window);
  const summary = summarize(orders, configFor(jobConfig).exclude, configFor(jobConfig).excludeQty);
  const email = buildEmail({ dateThai: now.date, roundLabel: window.roundLabel, roundTime: window.roundTime, orders, summary });
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(email.subject)}</title><style>body{margin:0;padding:16px;background:#ffffff;}</style></head><body>${email.html}</body></html>`;
  return { subject: email.subject, html, nowThai: now.hhmm, chartCount: 0, orderCount: orders.length };
}

module.exports = { id, label, steps, run, buildEmail, clock12, peek, preview };
