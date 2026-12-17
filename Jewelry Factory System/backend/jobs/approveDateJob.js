/**
 * Job: Approve Date mail (two rounds a day, set in config/autoJobs.json -> jobs.approveDate.times, e.g. ["12:00", "18:00"]).
 *
 * Lists the orders Production approved since the previous round (window by OrdHD.CreateDate, see jobs/approveWindow.js),
 * with a summary strip (orders, pieces, USD, EUR, silver weight), and emails it to jobs.approveDate (to / cc / bcc). Same subject as the
 * legacy mail "SSA_PO_01_Order Approve Daily"; the body is short: summary strip, then one band per customer with its orders 4 per row.
 * Data boundary: database SELECT on OrdHD only (services/approveOrdersService.js) + email. This job never writes to the database.
 * Customers appear by code only. Sunday is skipped. A round with no orders is skipped (no mail) unless jobs.approveDate.sendWhenEmpty is true.
 */
const { sendMail } = require('../services/mailService');
const { readApprovedOrders, summarize, DEFAULT_EXCLUDE_FROM_TOTALS } = require('../services/approveOrdersService');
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
const SUBJECT_BASE = 'SSA_PO_01_Order Approve Daily';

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

function esc(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const FONT = "font-family:Calibri,Tahoma,Arial,sans-serif;";
const NAVY = '#1f3864';
const BLUE = '#2f5597';
const TINT = '#e8eff8';
const LINE = '#d0d7e2';
const MUTE = '#4f5b69'; // secondary text, dark enough to read on white
const FRAME = '#b8c3d3'; // card and customer borders
const PAGE = '#f1f4f8'; // background around the card
const PER_ROW = 4; // orders per row under a customer

function kpiCell(name, value, unit, first) {
  const edge = first ? '' : `border-left:1px solid ${LINE};`;
  return `<td width="20%" valign="top" style="padding:14px 12px 16px 12px;${edge}"><div style="font-size:12px;color:${MUTE};">${name}</div><div style="padding-top:4px;font-size:20px;font-weight:bold;line-height:1.25;color:${NAVY};white-space:nowrap;">${value} <span style="font-size:13px;">${unit}</span></div></td>`;
}

function isExcluded(orderNo, prefixes) {
  const no = String(orderNo).toUpperCase();
  return (prefixes || []).some((p) => no.startsWith(p));
}

// Customers in order of first appearance (orders arrive sorted by order number); excluded-prefix orders stay listed but are not counted in the customer line
function groupByCustomer(orders, prefixes) {
  const groups = new Map();
  for (const o of orders) {
    if (!groups.has(o.customer)) groups.set(o.customer, { code: o.customer, list: [], count: 0, qty: 0, usd: 0 });
    const g = groups.get(o.customer);
    g.list.push(o);
    if (isExcluded(o.orderNo, prefixes)) continue;
    g.count += 1;
    g.qty += o.qty || 0;
    g.usd += o.amountUsd || 0;
  }
  return [...groups.values()];
}

function orderCell(o, prefixes) {
  if (!o) return `<td width="25%" style="border-bottom:1px solid ${LINE};">&nbsp;</td>`;
  const mark = isExcluded(o.orderNo, prefixes) ? ' *' : '';
  return `<td width="25%" valign="top" style="padding:4px 8px;border-bottom:1px solid ${LINE};font-size:12px;">${esc(o.orderNo)}${mark}<br><span style="color:${MUTE};">${money(o.amountUsd)}</span></td>`;
}

// One bordered table per customer; the spacer row of the card puts a gap between two of them
function boxOpen() {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;table-layout:fixed;border:1px solid ${FRAME};margin:0 0 12px 0;">`;
}

function customerBlock(g, prefixes) {
  const lines = [];
  for (let i = 0; i < g.list.length; i += PER_ROW) {
    const cells = [];
    for (let k = 0; k < PER_ROW; k += 1) cells.push(orderCell(g.list[i + k], prefixes));
    lines.push(`<tr>${cells.join('')}</tr>`);
  }
  const sub = `${g.count} ${g.count === 1 ? 'order' : 'orders'} &nbsp;·&nbsp; ${whole(g.qty)} pcs &nbsp;·&nbsp; $ ${money(g.usd)}`;
  return `${boxOpen()}<tr><td colspan="${PER_ROW}" style="padding:8px;background:${TINT};border-bottom:2px solid ${BLUE};font-size:13px;font-weight:bold;color:${NAVY};">${esc(g.code)} <span style="font-weight:normal;color:${MUTE};">&nbsp;${sub}</span></td></tr>\n${lines.join('\n')}</table>`;
}

/**
 * @param {{ dateThai: string, roundLabel: string, orders: object[], summary: object }} data
 * @returns {{ subject: string, html: string, text: string }}
 */
function buildEmail({ dateThai, roundLabel, orders, summary }, { test = false } = {}) {
  const day = formatDay(dateThai);
  const subject = `${test ? '[TEST] ' : ''}${SUBJECT_BASE} ${day}`;
  const heading = `ออเดอร์ Approve Date ${day} (${roundLabel})`;
  const prefixes = summary.excludedPrefixes || [];
  const summaryRows = [
    ['Total Order :', whole(summary.orders), 'Order'],
    ['Total Quantity :', whole(summary.qty), 'PCS'],
    ['Total Amount :', money(summary.usd), '$'],
    ['Total Amount :', money(summary.eur), '€'],
    ['Total Silver Weight :', money(summary.silverG || 0), 'g'],
  ];
  const kpiHtml = summaryRows.map(([name, value, unit], i) => kpiCell(name.replace(' :', ''), value, unit, i === 0)).join('');
  const groups = groupByCustomer(orders, prefixes);
  const bodyHtml = groups.length
    ? groups.map((g) => customerBlock(g, prefixes)).join('\n')
    : `${boxOpen()}<tr><td style="padding:10px 8px;font-size:13px;color:${MUTE};font-style:italic;">No orders in this round</td></tr></table>`;
  const note = summary.leftOutOfTotals
    ? `<p style="margin:10px 0 0 0;font-size:11px;color:${MUTE};">* Quantity, silver weight and amounts leave out ${summary.leftOutOfTotals} order(s) with prefix ${esc(prefixes.join(', '))}. Total Order counts every order.</p>`
    : '';

  const html = [
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${PAGE}" style="border-collapse:collapse;background:${PAGE};"><tr><td align="center" style="padding:20px 10px;">`,
    `<table role="presentation" width="680" align="center" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="border-collapse:collapse;width:680px;max-width:100%;background:#ffffff;border:1px solid ${FRAME};"><tr><td align="left" style="padding:22px 24px;${FONT}color:#1f2933;">`,
    '<p style="margin:0 0 10px 0;font-size:15px;">Dear ALL,</p>',
    `<p style="margin:0 0 12px 0;font-size:21px;font-weight:bold;line-height:1.3;color:${NAVY};">${esc(heading)}</p>`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;border-top:3px solid ${NAVY};border-bottom:1px solid ${LINE};"><tr>${kpiHtml}</tr></table>`,
    `<p style="margin:16px 0 8px 0;font-size:13px;font-weight:bold;color:${NAVY};">Orders ( Order No / Total Amt $ )</p>`,
    bodyHtml,
    note,
    `<p style="margin:12px 0 0 0;font-size:11px;color:${MUTE};">Sent automatically, please do not reply</p>`,
    '</td></tr></table>',
    '</td></tr></table>',
  ].filter(Boolean).join('\n');

  const textBody = groups.flatMap((g) => [
    `${g.code}  ${g.count} ${g.count === 1 ? 'order' : 'orders'}, ${whole(g.qty)} pcs, $ ${money(g.usd)}`,
    ...g.list.map((o) => `  ${o.orderNo}${isExcluded(o.orderNo, prefixes) ? ' *' : ''} / ${money(o.amountUsd)}`),
  ]);
  const text = [
    'Dear ALL,',
    heading,
    '',
    ...summaryRows.map(([name, value, unit]) => `${name} ${value} ${unit}`),
    '',
    'Orders ( Order No / Total Amt $ )',
    ...textBody,
    groups.length ? null : 'No orders in this round',
    summary.leftOutOfTotals ? `* Left out of quantity, silver weight and amounts (prefix ${prefixes.join(', ')}). Total Order counts every order.` : null,
    '',
    'Sent automatically, please do not reply',
  ].filter((line) => line !== null).join('\n');

  return { subject, html, text };
}

function configFor(jobConfig) {
  const exclude = jobConfig && Array.isArray(jobConfig.excludeFromTotals) ? jobConfig.excludeFromTotals : DEFAULT_EXCLUDE_FROM_TOTALS;
  return { exclude, sendWhenEmpty: Boolean(jobConfig && jobConfig.sendWhenEmpty) };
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
  if (round) return { ...roundWindow(dateThai, round.times, round.index), roundLabel: roundName(round.time) };
  const now = thaiNow();
  return { ...openWindow(now.date, now.minutes, roundTimes(jobConfig), now.seconds), roundLabel: roundName(now.hhmm) };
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

  const { exclude, sendWhenEmpty } = configFor(jobConfig);
  const window = windowFor({ jobConfig, round, dateThai });

  report('read', 'active');
  const orders = await readApprovedOrders(window); // a throw here leaves "read" as the failed step
  const summary = summarize(orders, exclude);
  report('read', 'done');

  const data = { summary: { ...summary, from: window.from, to: window.to, round: window.roundLabel } };
  if (!orders.length && !sendWhenEmpty) {
    return { status: 'skipped', message: `No approved orders between ${window.from} and ${window.to}, no mail`, recipientLists, data };
  }

  const email = buildEmail({ dateThai, roundLabel: window.roundLabel, orders, summary }, { test });
  if (dryRun) {
    return { status: 'dry-run', message: `${summary.orders} order(s) (not sent)`, email, recipientLists, data };
  }

  report('send', 'active');
  const result = await sendMail({ ...recipientLists, subject: email.subject, html: email.html, text: email.text });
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
    message: `${window.roundLabel}: ${summary.orders} order(s), ${whole(summary.qty)} pcs, $${money(summary.usd)} sent to ${result.accepted.length} address(es)${warning}`,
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
    result.orders = orders.map((o) => ({ orderNo: o.orderNo, customer: o.customer, qty: o.qty, amountUsd: o.amountUsd }));
    result.summary = summarize(orders, configFor(jobConfig).exclude);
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
  const summary = summarize(orders, configFor(jobConfig).exclude);
  const email = buildEmail({ dateThai: now.date, roundLabel: window.roundLabel, orders, summary });
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(email.subject)}</title><style>body{margin:0;padding:16px;background:#ffffff;}</style></head><body>${email.html}</body></html>`;
  return { subject: email.subject, html, nowThai: now.hhmm, chartCount: 0, orderCount: orders.length };
}

module.exports = { id, label, steps, run, buildEmail, peek, preview };
