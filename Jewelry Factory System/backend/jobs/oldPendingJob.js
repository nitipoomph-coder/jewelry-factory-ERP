/**
 * Job: Old Pending Orders mail, every Friday at the time in config/autoJobs.json -> jobs.oldPending.time (08:00 Thai).
 *
 * Replaces the legacy mail "SSA_PO_04_Old pending orders BBC/BBQ (<Sales>)": a short greeting, a line asking the reader to check the orders
 * that have been pending for more than minMonths months and to reply by a date, then one table: Order, Cust, Sales, PO, Date, Due, Plan,
 * Export, Qty, Balance, Status (percent finished at QC, coloured). Oldest order date first.
 * One mail per sales person: jobs.oldPending.groups[] = { name, sales: [exact OrdHD.SalesName values], to, cc, bcc }. A group with no old pending
 * order that Friday gets no mail. No address is written in the code; the owner types them into the config.
 * Orders: prefixes (default BBC, BBQ), not closed (CloseStatus = 'N'), order date at least minMonths (3) and at most maxMonths (5, null = no limit)
 * before the send date, counted back from it. Details and the column sources: services/oldPendingService.js, docs/modules/auto-jobs-old-pending.md.
 * Data boundary: database SELECT on OrdHD and OrdDT only + email. This job never writes to the database. The only thing it writes is the small
 * file data/old-pending-sent.json (which groups were already mailed today), after a real scheduled mail was accepted.
 * Why that file: one run sends several mails but the scheduler retries a whole run. If group 2 fails after group 1 was accepted, the retry sends
 * only the groups that are still missing, so nobody gets the same mail twice.
 * Rules: the scheduled run sends on Fridays only (runDays: [5]). A manual send (mode 'mail') works on any day and ignores the file.
 * A test mail needs an address (scripts/test-old-pending.js --to=...) and goes to that address only, never to the real recipients.
 * Customers appear by code only (never the name).
 */
const fs = require('fs');
const path = require('path');
const { sendMail } = require('../services/mailService');
const { readOldPendingOrders, assignToGroups, ageWindow, addDays, PREFIX_PATTERN } = require('../services/oldPendingService');
const { loadConfig, resolveRecipients } = require('./jobConfig');
const { weekdayOf } = require('./runDays');

const id = 'oldPending';
const label = 'Old Pending Orders Mail';
// Steps shown on the Auto Jobs page after the automatic "Scheduled time" step
const steps = [
  { key: 'read', label: 'Read orders' },
  { key: 'send', label: 'Send mail' },
  { key: 'accepted', label: 'Mail server accepted' },
];

// Start of the subject, as the legacy mail (never "FW:"). The mail adds "BBC/BBQ (<group>) <date>" after it.
const SUBJECT_PREFIX = 'SSA_PO_04_Old pending orders';
const FRIDAY = 5;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const SENT_PATH = path.join(__dirname, '..', 'data', 'old-pending-sent.json');

const DEFAULTS = { prefixes: ['BBC', 'BBQ'], minMonths: 3, maxMonths: 5, replyByDays: 5 };

// "2026-12-25" -> "25 December 2026" (Gregorian year)
function formatDay(dateThai) {
  const [year, month, day] = dateThai.split('-');
  return `${Number(day)} ${MONTHS[Number(month) - 1]} ${year}`;
}

// "2026-12-25" -> "25/12/26" (the legacy form) and "25/12/2026" (the reply-by date in the sentence); null -> ""
function shortDay(day) {
  if (!day) return '';
  const [y, m, d] = day.split('-');
  return `${d}/${m}/${y.slice(2)}`;
}
function longDay(day) {
  const [y, m, d] = day.split('-');
  return `${d}/${m}/${y}`;
}

function whole(value) {
  return value.toLocaleString('en-US', { maximumFractionDigits: 0 });
}

function esc(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const FONT = 'font-family:Calibri,Tahoma,Arial,sans-serif;';
const NAVY = '#1f3864';
const HEADROW = '#eef1f6';
const LINE = '#d0d7e2';
const ROWLINE = '#e6ebf2';
const INK = '#1f2933';
const MUTE = '#4f5b69';
const NEGATIVE = '#c00000';
// Status colours of the legacy form (green from 85 %, orange from 50 %, otherwise red), darker so white text reads on them
const GREEN = '#4d7c0f';
const ORANGE = '#b45309';
const RED = '#c00000';

const statusColor = (percent) => (percent > 84.99 ? GREEN : percent > 49.99 ? ORANGE : RED);
const percentText = (percent) => `${Math.round(percent)}%`;

// Column heading, alignment and width (the table is a fixed 840px wide, left aligned)
const COLS = [
  { head: 'Order', align: 'left', width: 100 },
  { head: 'Cust', align: 'left', width: 56 },
  { head: 'Sales', align: 'left', width: 110 },
  { head: 'PO', align: 'left', width: 120 },
  { head: 'Date', align: 'center', width: 66 },
  { head: 'Due', align: 'center', width: 66 },
  { head: 'Plan', align: 'center', width: 66 },
  { head: 'Export', align: 'center', width: 66 },
  { head: 'Qty', align: 'right', width: 58 },
  { head: 'Balance', align: 'right', width: 66 },
  { head: 'Status', align: 'center', width: 66 },
];
const TABLE_WIDTH = COLS.reduce((sum, c) => sum + c.width, 0);

function cell(col, content, extra = '') {
  const c = COLS[col];
  return `<td align="${c.align}" style="padding:7px 8px;border-bottom:1px solid ${ROWLINE};font-size:13px;color:${INK};text-align:${c.align};${extra}">${content}</td>`;
}

function orderRow(o) {
  const bal = o.balance < 0 ? `<span style="color:${NEGATIVE};">${whole(o.balance)}</span>` : whole(o.balance);
  const status = `<td align="center" bgcolor="${statusColor(o.percent)}" style="padding:7px 8px;border-bottom:1px solid ${ROWLINE};background:${statusColor(o.percent)};font-size:13px;font-weight:bold;color:#ffffff;text-align:center;white-space:nowrap;">${percentText(o.percent)}</td>`;
  return `<tr>${[
    cell(0, esc(o.orderNo), 'white-space:nowrap;'),
    cell(1, esc(o.customer), 'white-space:nowrap;'),
    cell(2, esc(o.sales)),
    cell(3, esc(o.po)),
    cell(4, shortDay(o.orderDate), 'white-space:nowrap;'),
    cell(5, shortDay(o.dueDate), 'white-space:nowrap;'),
    cell(6, shortDay(o.planDate), 'white-space:nowrap;'),
    cell(7, shortDay(o.exportDate), 'white-space:nowrap;'),
    cell(8, whole(o.qty), 'white-space:nowrap;'),
    cell(9, bal, 'white-space:nowrap;'),
  ].join('')}${status}</tr>`;
}

/**
 * @param {{ dateThai: string, group: { name: string, greeting?: string }, orders: object[], minMonths: number, prefixes: string[], replyByDays: number }} data
 * @returns {{ subject: string, html: string, text: string }}
 *   Written for Outlook desktop: tables and inline styles only (no flex, grid, class or style block), plus a plain-text version.
 */
function buildEmail({ dateThai, group, orders, minMonths, prefixes, replyByDays }, { test = false } = {}) {
  const kinds = prefixes.join('/');
  const subject = `${test ? '[TEST] ' : ''}${SUBJECT_PREFIX} ${kinds} (${group.name}) ${formatDay(dateThai)}`;
  const replyBy = longDay(addDays(dateThai, replyByDays));
  const greeting = group.greeting || `Dear ${group.name},`;
  const ask = `Please check the orders below that have been pending for more than ${minMonths} months and reply by ${replyBy}.`;
  const totalQty = orders.reduce((s, o) => s + o.qty, 0);
  const totalBal = orders.reduce((s, o) => s + o.balance, 0);

  const html = [
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="border-collapse:collapse;background:#ffffff;"><tr><td align="left" style="padding:16px;${FONT}color:${INK};">`,
    `<p style="margin:0 0 10px 0;font-size:15px;color:${INK};">${esc(greeting)}</p>`,
    `<p style="margin:0 0 14px 0;font-size:15px;color:${INK};">${esc(ask)}</p>`,
    `<table role="presentation" width="${TABLE_WIDTH}" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;table-layout:fixed;width:${TABLE_WIDTH}px;border:1px solid ${LINE};">`,
    `<colgroup>${COLS.map((c) => `<col width="${c.width}" />`).join('')}</colgroup>`,
    `<tr><td colspan="${COLS.length}" bgcolor="${NAVY}" style="padding:10px 12px;background:${NAVY};font-size:16px;font-weight:bold;color:#ffffff;">Old pending orders ${esc(kinds)} (${esc(group.name)})</td></tr>`,
    `<tr>${COLS.map((c) => `<td align="${c.align}" style="padding:8px;background:${HEADROW};border-bottom:1px solid ${LINE};font-size:13px;font-weight:bold;color:${INK};text-align:${c.align};white-space:nowrap;">${c.head}</td>`).join('')}</tr>`,
    ...orders.map(orderRow),
    `<tr><td colspan="8" align="left" style="padding:8px;background:${HEADROW};font-size:13px;font-weight:bold;color:${NAVY};">Total ${whole(orders.length)} order(s)</td><td align="right" style="padding:8px;background:${HEADROW};font-size:13px;font-weight:bold;color:${NAVY};text-align:right;white-space:nowrap;">${whole(totalQty)}</td><td align="right" style="padding:8px;background:${HEADROW};font-size:13px;font-weight:bold;color:${totalBal < 0 ? NEGATIVE : NAVY};text-align:right;white-space:nowrap;">${whole(totalBal)}</td><td style="padding:8px;background:${HEADROW};">&nbsp;</td></tr>`,
    '</table>',
    `<p style="margin:12px 0 0 0;font-size:11px;color:${MUTE};">Sent automatically, please do not reply</p>`,
    '</td></tr></table>',
  ].join('\n');

  const line = (o) => [o.orderNo, o.customer, o.sales, o.po, shortDay(o.orderDate), shortDay(o.dueDate), shortDay(o.planDate), shortDay(o.exportDate), whole(o.qty), whole(o.balance), percentText(o.percent)].join(' | ');
  const text = [
    greeting,
    '',
    ask,
    '',
    COLS.map((c) => c.head).join(' | '),
    ...orders.map(line),
    '',
    `Total ${whole(orders.length)} order(s) | Qty ${whole(totalQty)} | Balance ${whole(totalBal)}`,
    '',
    'Sent automatically, please do not reply',
  ].join('\n');

  return { subject, html, text };
}

// Thai calendar date 'YYYY-MM-DD' -> is it a Friday (computed from the date alone, never from the machine's time zone)
const isFriday = (dateThai) => weekdayOf(dateThai) === FRIDAY;

const asInt = (value, name, min, max) => {
  if (!Number.isInteger(value) || value < min || (max !== undefined && value > max)) {
    throw new Error(`jobs.oldPending.${name} must be a whole number${max === undefined ? ` from ${min}` : ` from ${min} to ${max}`}, got ${JSON.stringify(value)}`);
  }
  return value;
};

/**
 * Checks and fills in the jobs.oldPending block. Throws a clear message on a mistake (a typo must not silently drop a sales person).
 * @returns {{ prefixes: string[], minMonths: number, maxMonths: number|null, replyByDays: number, groups: { name: string, sales: string[], to: any, cc: any, bcc: any, greeting?: string }[] }}
 */
function readSettings(jobConfig) {
  const cfg = jobConfig || {};
  const prefixes = (cfg.prefixes === undefined ? DEFAULTS.prefixes : cfg.prefixes);
  if (!Array.isArray(prefixes) || !prefixes.length || !prefixes.every((p) => PREFIX_PATTERN.test(String(p)))) {
    throw new Error('jobs.oldPending.prefixes must be a non-empty list such as ["BBC", "BBQ"]');
  }
  const minMonths = asInt(cfg.minMonths === undefined ? DEFAULTS.minMonths : cfg.minMonths, 'minMonths', 1, 120);
  const maxMonths = cfg.maxMonths === null ? null : asInt(cfg.maxMonths === undefined ? DEFAULTS.maxMonths : cfg.maxMonths, 'maxMonths', minMonths, 240);
  const replyByDays = asInt(cfg.replyByDays === undefined ? DEFAULTS.replyByDays : cfg.replyByDays, 'replyByDays', 0, 60);

  if (!Array.isArray(cfg.groups) || !cfg.groups.length) throw new Error('jobs.oldPending.groups must list at least one sales person');
  const names = new Set();
  const owners = new Map();
  const groups = cfg.groups.map((g, i) => {
    const sales = (Array.isArray(g && g.sales) ? g.sales : g && g.sales ? [g.sales] : []).map((s) => String(s).trim()).filter(Boolean);
    if (!sales.length) throw new Error(`jobs.oldPending.groups[${i}] needs "sales" (the OrdHD.SalesName values of this person)`);
    const name = String((g && g.name) || sales[0]).trim();
    if (names.has(name.toLowerCase())) throw new Error(`jobs.oldPending.groups: the name "${name}" is used twice`);
    names.add(name.toLowerCase());
    for (const s of sales) {
      const key = s.toLowerCase();
      if (owners.has(key)) throw new Error(`jobs.oldPending.groups: the sales name "${s}" is in both "${owners.get(key)}" and "${name}"`);
      owners.set(key, name);
    }
    return { name, sales, to: g.to, cc: g.cc, bcc: g.bcc, ...(g.greeting ? { greeting: String(g.greeting) } : {}) };
  });
  return { prefixes: prefixes.map((p) => String(p).toUpperCase()), minMonths, maxMonths, replyByDays, groups };
}

// ---- the file that remembers which groups were already mailed today ----

function readSent(dateThai, sentPath = SENT_PATH) {
  try {
    const parsed = JSON.parse(fs.readFileSync(sentPath, 'utf8'));
    if (parsed && parsed.date === dateThai && parsed.sent && typeof parsed.sent === 'object') return new Set(Object.keys(parsed.sent));
  } catch {
    // no file or a broken file: nothing was sent yet
  }
  return new Set();
}

/** Adds one group to today's list (temporary file, then rename). A new day starts a new list. Never throws: the mail is already out. */
function markSent(dateThai, name, sentPath = SENT_PATH) {
  try {
    let sent = {};
    try {
      const parsed = JSON.parse(fs.readFileSync(sentPath, 'utf8'));
      if (parsed && parsed.date === dateThai && parsed.sent && typeof parsed.sent === 'object') sent = parsed.sent;
    } catch {
      // start a new list
    }
    sent[name] = new Date().toISOString();
    fs.mkdirSync(path.dirname(sentPath), { recursive: true });
    const tmp = `${sentPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ date: dateThai, sent }, null, 2), 'utf8');
    fs.renameSync(tmp, sentPath);
  } catch (err) {
    console.error(`❌ [AUTO JOBS] old pending sent file not saved, a retry may repeat the mail of ${name}: ${err.message}`);
  }
}

/**
 * @param {{ jobConfig: object, allowedDomains: string[], dateThai: string, report?: Function, test?: boolean, dryRun?: boolean,
 *           overrides?: { to?: any, cc?: any, bcc?: any }, mode?: 'schedule'|'mail'|'save'|'both', groupName?: string, sentPath?: string }} ctx
 *   Scheduled run = mode 'schedule' (the default) without test or dryRun: only that run skips a day that is not a Friday, and only that run
 *   reads and writes the sent file. groupName limits the run to one group (test script). A test mail needs overrides.to.
 * @returns {Promise<{ status: 'ok'|'skipped'|'dry-run', message: string, email?: object, emails?: object[], recipientLists: object, recipientResults?: object[], data?: object }>}
 *   Throws when a mail failed and the run may be retried (the groups already mailed are not mailed again).
 */
async function run({ jobConfig, allowedDomains, dateThai, report = () => {}, test = false, dryRun = false, overrides = {}, mode = 'schedule', groupName, sentPath }) {
  const noRecipients = { to: [], cc: [], bcc: [] };
  if (mode === 'save') return { status: 'skipped', message: 'This job has no database save', recipientLists: noRecipients };
  const real = mode === 'schedule' && !test && !dryRun;
  // Not a Friday: nothing to do, and a config typo must not make the run retry on the other six days
  if (real && !isFriday(dateThai)) return { status: 'skipped', message: `Not a Friday (${dateThai}), no mail`, recipientLists: noRecipients };

  const settings = readSettings(jobConfig);
  if (test && !(overrides && overrides.to)) {
    throw new Error('A test mail needs an address: run scripts/test-old-pending.js --to=name@clljewelry.com (a test never goes to the real recipients of the groups)');
  }
  let groups = settings.groups;
  if (groupName) {
    groups = groups.filter((g) => g.name.toLowerCase() === String(groupName).toLowerCase());
    if (!groups.length) throw new Error(`No group named "${groupName}" in jobs.oldPending.groups`);
  }

  // Recipients of every group are checked before anything is read or sent. A dry run only reports the problem.
  const warnings = [];
  const listsOf = new Map();
  for (const g of groups) {
    try {
      listsOf.set(g.name, resolveRecipients(overrides && overrides.to ? overrides : g, allowedDomains));
    } catch (err) {
      if (!dryRun) throw new Error(`group "${g.name}": ${err.message}`);
      listsOf.set(g.name, noRecipients);
      warnings.push(`group "${g.name}": ${err.message}`);
    }
  }
  const allLists = { to: [], cc: [], bcc: [] };
  for (const l of listsOf.values()) for (const f of ['to', 'cc', 'bcc']) allLists[f] = [...new Set([...allLists[f], ...l[f]])];

  report('read', 'active');
  const found = await readOldPendingOrders({ dateThai, prefixes: settings.prefixes, minMonths: settings.minMonths, maxMonths: settings.maxMonths }); // a throw leaves "read" as the failed step
  const { byGroup, unmatched } = assignToGroups(found.orders, groups);
  report('read', 'done');

  const sentToday = real ? readSent(dateThai, sentPath) : new Set();
  const entries = groups.map((g) => {
    const orders = byGroup.get(g.name);
    const email = orders.length ? buildEmail({ dateThai, group: g, orders, minMonths: settings.minMonths, prefixes: settings.prefixes, replyByDays: settings.replyByDays }, { test }) : null;
    return { group: g, orders, email, lists: listsOf.get(g.name), alreadySent: sentToday.has(g.name) };
  });
  const data = {
    window: { from: found.from, to: found.to },
    groups: entries.map((e) => ({ name: e.group.name, orders: e.orders.length, mail: !e.orders.length ? 'none' : e.alreadySent ? 'already sent' : 'to send' })),
    unmatched,
    ...(warnings.length ? { warnings } : {}),
  };
  const withOrders = entries.filter((e) => e.orders.length);
  const notes = [
    ...(unmatched.length ? [`sales names with no group: ${unmatched.map((u) => `${u.sales} (${u.orders})`).join(', ')}`] : []),
    ...warnings,
  ];
  const noteText = notes.length ? ` | ${notes.join(' | ')}` : '';

  if (dryRun) {
    const emails = withOrders.map((e) => ({ group: e.group.name, orders: e.orders.length, ...e.email, recipientLists: e.lists }));
    return {
      status: 'dry-run',
      message: `${withOrders.length} mail(s), ${found.orders.length} order(s) (not sent)${noteText}`,
      email: emails[0],
      emails,
      recipientLists: allLists,
      data,
    };
  }

  const todo = withOrders.filter((e) => !e.alreadySent);
  if (!todo.length) {
    const why = withOrders.length ? 'every mail of today was already sent' : `no old pending orders for any of the ${groups.length} group(s)`;
    return { status: 'skipped', message: `${why}, no mail${noteText}`, recipientLists: allLists, data };
  }

  report('send', 'active');
  const sent = [];
  const failures = [];
  const recipientResults = [];
  for (const e of todo) {
    let result;
    try {
      result = await sendMail({ ...e.lists, subject: e.email.subject, html: e.email.html, text: e.email.text, fromName: jobConfig.fromName });
    } catch (err) {
      failures.push(`${e.group.name}: ${err.message}`);
      continue;
    }
    // Nothing accepted -> this group failed (safe to retry). Some accepted -> the mail went out, never mail it again.
    if (!result.accepted.length) {
      failures.push(`${e.group.name}: mail server rejected every address (${result.rejected.join(', ')})`);
      continue;
    }
    if (real) markSent(dateThai, e.group.name, sentPath);
    sent.push(e);
    const accepted = new Set(result.accepted.map((a) => a.toLowerCase()));
    for (const field of ['to', 'cc', 'bcc']) {
      for (const address of e.lists[field]) recipientResults.push({ group: e.group.name, address, field, result: accepted.has(address) ? 'accepted' : 'rejected' });
    }
  }
  report('send', sent.length ? 'done' : 'failed');
  if (failures.length) {
    report('accepted', 'failed');
    const already = sent.length ? ` (already mailed: ${sent.map((e) => e.group.name).join(', ')})` : '';
    throw new Error(`Old pending mail failed for ${failures.join('; ')}${already}`);
  }
  report('accepted', 'done');

  const rejected = recipientResults.filter((r) => r.result === 'rejected').map((r) => r.address);
  const warning = rejected.length ? ` | rejected: ${rejected.join(', ')}` : '';
  return {
    status: 'ok',
    message: `${sent.length} mail(s): ${sent.map((e) => `${e.group.name} ${e.orders.length}`).join(', ')}${warning}${noteText}`,
    recipientLists: allLists,
    recipientResults,
    data,
  };
}

module.exports = { id, label, steps, runDays: [FRIDAY], run, buildEmail, readSettings, readSent, markSent, isFriday, formatDay, shortDay, longDay, ageWindow };
