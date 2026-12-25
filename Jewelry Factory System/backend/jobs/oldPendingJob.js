/**
 * Job: Old Pending Orders mail, every Friday at the time in config/autoJobs.json -> jobs.oldPending.time (08:00 Thai).
 *
 * TO CHANGE HOW THE MAIL LOOKS (widths, font sizes, row heights, headings, subject): edit the block "Look of the mail" below, nothing else.
 * It uses the same names as approveDateJob.js. The colours are in jobs/mailTheme.js (REPORT).
 *
 * The mail: one table per sales name ("Team: <OrdHD.SalesName>") with the headings, the Total row and then one row per customer code, largest
 * amount first. No greeting and no words above the tables (the owner, 2026-12-23 / 2026-12-24); a group may set its own "greeting". It replaces the
 * legacy mail "SSA_PO_04_Old pending orders BBC/BBQ (<Sales>)".
 * One mail per group: jobs.oldPending.groups[] = { name, sales: [exact OrdHD.SalesName values] or "*", to, cc, bcc }. "*" = every sales name
 * no other group lists, so one group with "*" gives one mail with every team. A group with no old pending order that Friday gets no mail.
 * No address is written in the code; the owner types them into the config.
 * Orders: prefixes (default BBC, BBQ), not closed (CloseStatus = 'N'), order date at least minMonths (6) and at most maxMonths (default null = no limit)
 * before the send date, counted back from it. Details and the column sources: services/oldPendingService.js, docs/modules/auto-jobs-old-pending.md.
 * Excel files (jobs/oldPendingExcel.js): only when jobs.oldPending.attachExcel is true, off by default (the owner, 2026-12-25).
 * Data boundary: database SELECT on OrdHD and OrdDT only + email. This job never writes to the database. The only thing it writes is the small
 * file data/old-pending-sent.json (which groups were already mailed today), after a real scheduled mail was accepted.
 * Why that file: one run sends several mails but the scheduler retries a whole run. If group 2 fails after group 1 was accepted, the retry sends
 * only the groups that are still missing, so nobody gets the same mail twice.
 * Rules: the scheduled run sends on Fridays only (runDays: [5]). A manual send (mode 'mail') works on any day and ignores the file.
 * A test mail is the same mail as the real one and goes only to the test address ("testTo" in the config or --to=), never to the
 * real recipients of the groups (jobConfig.recipientsFor).
 * Auto Jobs page: peek() feeds the Run now panel (who has old pending orders now, which mail carries them and to whom; one SELECT, no Excel
 * file) and preview() shows the mail of the first group that has orders. Both only read: nothing is sent or written.
 * Customers appear by code only (never the name).
 */
const path = require('path');
const mailService = require('../services/mailService'); // looked up at send time, so a test script can replace sendMail
const { readOldPendingOrders, assignToGroups, ageWindow, PREFIX_PATTERN, ALL_SALES } = require('../services/oldPendingService');
const { loadConfig, recipientsFor, noRecipients } = require('./jobConfig');
const { formatDayLong, thaiNow } = require('./thaiTime');
const { FRIDAY, isFriday } = require('./runDays');
const { money, whole, esc } = require('./mailFormat');
const { REPORT, FOOTER_TEXT, reportMail, previewPage } = require('./mailTheme');
const { teamFileName, teamFiles, excelAttachments } = require('./oldPendingExcel');
const { recipientResultsOf } = require('./sendJobMail');
const { readJson, writeJsonAtomic } = require('./jsonFile');

const id = 'oldPending';
const label = 'Old Pending Orders Mail';
// Steps shown on the Auto Jobs page after the automatic "Scheduled time" step
const steps = [
  { key: 'read', label: 'Read orders' },
  { key: 'send', label: 'Send mail' },
  { key: 'accepted', label: 'Mail server accepted' },
];

// ---- Look of the mail: change the words and numbers here (px), nothing else is needed ----

const SUBJECT_PREFIX = 'SSA_Old Pending Orders'; // start of the subject; the mail adds "BBC/BBQ (<group>) <date>" after it (never "FW:")
const HEADS = ['Orders', 'Qty', 'Amount $']; // headings after the first one; the first is the age of the orders ("> 6 Months", see ageHeading)

const COLS = [105, 65, 80, 130]; // column widths: customer code, Orders, Qty, Amount $ (the table is as wide as the four together)
const ALIGN = ['left', 'center', 'center', 'right']; // where the text stands in these four columns

const BAND_FONT = 18; // font size of the team bar ("Team: ...")
const HEAD_FONT = 16; // of the heading row
const TOTAL_FONT = 16; // of the Total row
const ROW_FONT = 13; // of the customer rows

const BAND_PAD = 10; // row height: space above and below the text of the team bar
const HEAD_PAD = 4; // of the heading row
const TOTAL_PAD = 6; // of the Total row
const CUSTOMER_PAD = 1; // of the customer rows

const SIDE_PAD = 10; // space left and right of the text in a cell
const TEAM_GAP = 16; // space between two team tables

// These follow the numbers above, nothing to change here
const TABLE_WIDTH = COLS.reduce((sum, width) => sum + width, 0);
const HEAD_LINE = HEAD_FONT + 1; // line heights
const TOTAL_LINE = TOTAL_FONT - 1;
const CUSTOMER_LINE = ROW_FONT + 1;

// ---- The numbers of the mail ----

// Older than 6 months, no upper limit (the owner, 2026-12-23)
const DEFAULTS = { prefixes: ['BBC', 'BBQ'], minMonths: 6, maxMonths: null, attachExcel: false };
const SENT_PATH = path.join(__dirname, '..', 'data', 'old-pending-sent.json');

// How old the orders are: "> 6 Months" without an upper limit, "3-5 Months" with one
const ageHeading = (minMonths, maxMonths) => (maxMonths === null ? `> ${minMonths} Months` : `${minMonths}-${maxMonths} Months`);
const cents = (n) => Math.round(n * 100) / 100;
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The orders of one mail per sales name ("Team"), then per customer code: how many orders, their qty and amount (USD, to the cent).
 * Teams by name; customers by amount, largest first, the same amount by code (the mail never changes order between two reads).
 * @returns {{ sales: string, rows: { customer: string, orders: number, qty: number, amount: number }[], total: { orders: number, qty: number, amount: number } }[]}
 */
function summarize(orders) {
  const teams = new Map();
  for (const o of orders) {
    const team = o.sales || '(blank)';
    const customer = o.customer || '(blank)';
    if (!teams.has(team)) teams.set(team, new Map());
    const rows = teams.get(team);
    const row = rows.get(customer) || { customer, orders: 0, qty: 0, amount: 0 };
    row.orders += 1;
    row.qty += o.qty;
    row.amount += o.amount || 0;
    rows.set(customer, row);
  }
  return [...teams.keys()].sort(byText).map((sales) => {
    const rows = [...teams.get(sales).values()]
      .map((r) => ({ ...r, qty: cents(r.qty), amount: cents(r.amount) }))
      .sort((a, b) => b.amount - a.amount || byText(a.customer, b.customer));
    const sum = (key) => rows.reduce((s, r) => s + r[key], 0);
    return { sales, rows, total: { orders: sum('orders'), qty: cents(sum('qty')), amount: cents(sum('amount')) } };
  });
}

// "SSA_Old Pending Orders BBC/BBQ (SalesA) 25 December 2026": the subject of a group's mail
function subjectOf(dateThai, groupName, prefixes) {
  return `${SUBJECT_PREFIX} ${prefixes.join('/')} (${groupName}) ${formatDayLong(dateThai)}`;
}

// ---- The table: one function per kind of cell, the same names as in approveDateJob.js. big = the Total row, otherwise a customer row ----

const fontOf = (big) => (big
  ? `line-height:${TOTAL_LINE}px;font-size:${TOTAL_FONT}px;font-weight:bold;`
  : `line-height:${CUSTOMER_LINE}px;font-size:${ROW_FONT}px;font-weight:normal;`);
const boxOf = (big) => (big
  ? `padding:${TOTAL_PAD}px ${SIDE_PAD}px;${fontOf(big)}border-bottom:2px solid ${REPORT.BORDER};background:${REPORT.TOTAL_ROW_BG};`
  : `padding:${CUSTOMER_PAD}px ${SIDE_PAD}px;${fontOf(big)}border-bottom:1px solid ${REPORT.ROW_RULE};`);
const COLUMN_LINE = `border-left:1px solid ${REPORT.BORDER};`;

// The team bar over all columns: white on navy
function bandRow(text) {
  return `<tr><td colspan="${COLS.length}" bgcolor="${REPORT.HEADING}" style="padding:${BAND_PAD}px 12px;background:${REPORT.HEADING};font-size:${BAND_FONT}px;font-weight:bold;line-height:1.3;color:${REPORT.HEADING_TEXT};">${esc(text)}</td></tr>`;
}

// The Excel file of the team under its bar, so the reader knows which attachment to open (only when files are attached)
function excelRow(filename) {
  return `<tr><td colspan="${COLS.length}" style="padding:4px ${SIDE_PAD}px;border-bottom:1px solid ${REPORT.BORDER};font-size:${ROW_FONT}px;color:${REPORT.TEXT};">Excel file: ${esc(filename)}</td></tr>`;
}

// One heading. The width stands on the cell too: classic Outlook does not follow the <col> widths (measured 2026-12-25)
function headerCell(text, col) {
  return `<td width="${COLS[col]}" align="${ALIGN[col]}" style="padding:${HEAD_PAD}px ${SIDE_PAD}px;background:${REPORT.HEADER_ROW_BG};border-bottom:1px solid ${REPORT.BORDER};${col ? COLUMN_LINE : ''}font-size:${HEAD_FONT}px;line-height:${HEAD_LINE}px;font-weight:bold;color:${REPORT.TEXT};text-align:${ALIGN[col]};white-space:nowrap;">${esc(text)}</td>`;
}

// The first cell of a row: "Total" (navy) or the customer code (black)
function labelCell(text, big) {
  return `<td align="${ALIGN[0]}" style="${boxOf(big)}color:${big ? REPORT.HEADING : REPORT.ROW_TEXT};text-align:${ALIGN[0]};white-space:nowrap;">${esc(text)}</td>`;
}

// A number: blue in the Total row, black in a customer row. A sign ("$") stays at the left edge of the cell and the number at the right edge, so the
// signs line up in the column: a small inner table with two cells, which Outlook draws correctly
function valueCell(value, big, col, sign) {
  const color = `color:${big ? REPORT.NUMBER : REPORT.ROW_TEXT};`;
  const inner = `padding:0;${fontOf(big)}${color}white-space:nowrap;`;
  const content = sign
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;${REPORT.FONT}"><tr><td align="left" style="${inner}text-align:left;">${sign}</td><td align="right" style="${inner}text-align:right;">${value}</td></tr></table>`
    : value;
  return `<td align="${ALIGN[col]}" style="${boxOf(big)}${color}${COLUMN_LINE}text-align:${ALIGN[col]};white-space:nowrap;">${content}</td>`;
}

// One row: "Total" or a customer code, then Orders, Qty and Amount $
function dataRow(text, r, big) {
  return `<tr>${labelCell(text, big)}${valueCell(whole(r.orders), big, 1)}${valueCell(whole(r.qty), big, 2)}${valueCell(money(r.amount), big, 3, '$')}</tr>`;
}

// The table of one sales name, from top to bottom
function teamTable(team, heads, filename) {
  return [
    `<table role="presentation" width="${TABLE_WIDTH}" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;table-layout:fixed;width:${TABLE_WIDTH}px;border:1px solid ${REPORT.BORDER};${REPORT.FONT}">`,
    `<colgroup>${COLS.map((width) => `<col width="${width}" />`).join('')}</colgroup>`,
    bandRow(`Team: ${team.sales}`),
    filename ? excelRow(filename) : '',
    `<tr>${heads.map(headerCell).join('')}</tr>`,
    dataRow('Total', team.total, true),
    ...team.rows.map((r) => dataRow(r.customer, r, false)),
    '</table>',
  ].join('');
}

/**
 * @param {{ dateThai: string, group: { name: string, greeting?: string }, orders: object[], prefixes: string[], minMonths?: number, maxMonths?: number|null, attachExcel?: boolean }} data
 * @returns {{ subject: string, html: string, text: string, attachmentNames: string[] }}
 *   Written for Outlook desktop: tables and inline styles only (no flex, grid, class or style block), plus a plain-text version.
 *   orders need sales, customer, qty and amount (summarize). minMonths / maxMonths: the age the orders were read with, for the first heading.
 *   attachmentNames: the Excel files that go with the mail, one per sales name (built by excelAttachments); empty when attachExcel is off, and
 *   then the mail has no "Excel file:" line.
 */
function buildEmail({ dateThai, group, orders, prefixes, minMonths = DEFAULTS.minMonths, maxMonths = DEFAULTS.maxMonths, attachExcel = DEFAULTS.attachExcel }) {
  const subject = subjectOf(dateThai, group.name, prefixes);
  const greeting = group.greeting || ''; // none by default (the owner, 2026-12-24); a group's own "greeting" in the config is shown first
  const heads = [ageHeading(minMonths, maxMonths), ...HEADS];
  const teams = summarize(orders);
  const files = attachExcel ? teamFiles(dateThai, orders) : [];
  const fileOf = new Map(files.map((f) => [f.sales, f.filename]));

  // The gap between two teams is an empty paragraph of a fixed height (Outlook ignores a margin on a table)
  const gap = `<p style="margin:0;height:${TEAM_GAP}px;line-height:${TEAM_GAP}px;font-size:1px;">&nbsp;</p>`;
  const html = reportMail([
    greeting ? `<p style="margin:0 0 14px 0;font-size:15px;color:${REPORT.TEXT};">${esc(greeting)}</p>` : '',
    teams.map((t) => teamTable(t, heads, fileOf.get(t.sales))).join(gap),
  ]);

  const textRow = (first, r) => [first, whole(r.orders), whole(r.qty), `$${money(r.amount)}`].join(' | ');
  const text = [
    ...(greeting ? [greeting, ''] : []),
    ...teams.flatMap((t) => [
      `Team: ${t.sales}`,
      ...(attachExcel ? [`Excel file: ${fileOf.get(t.sales)}`] : []),
      heads.join(' | '),
      textRow('Total', t.total),
      ...t.rows.map((r) => textRow(r.customer, r)),
      '',
    ]),
    FOOTER_TEXT,
  ].join('\n');

  return { subject, html, text, attachmentNames: files.map((f) => f.filename) };
}

// ---- The settings: the jobs.oldPending block of config/autoJobs.json ----

const asInt = (value, name, min, max) => {
  if (!Number.isInteger(value) || value < min || (max !== undefined && value > max)) {
    throw new Error(`jobs.oldPending.${name} must be a whole number${max === undefined ? ` from ${min}` : ` from ${min} to ${max}`}, got ${JSON.stringify(value)}`);
  }
  return value;
};

/**
 * Checks and fills in the jobs.oldPending block. Throws a clear message on a mistake (a typo must not silently drop a sales person).
 * @returns {{ prefixes: string[], minMonths: number, maxMonths: number|null, attachExcel: boolean, groups: { name: string, sales: string[], to: any, cc: any, bcc: any, greeting?: string }[] }}
 */
function readSettings(jobConfig) {
  const cfg = jobConfig || {};
  const prefixes = (cfg.prefixes === undefined ? DEFAULTS.prefixes : cfg.prefixes);
  if (!Array.isArray(prefixes) || !prefixes.length || !prefixes.every((p) => PREFIX_PATTERN.test(String(p)))) {
    throw new Error('jobs.oldPending.prefixes must be a non-empty list such as ["BBC", "BBQ"]');
  }
  const minMonths = asInt(cfg.minMonths === undefined ? DEFAULTS.minMonths : cfg.minMonths, 'minMonths', 1, 120);
  const rawMax = cfg.maxMonths === undefined ? DEFAULTS.maxMonths : cfg.maxMonths;
  const maxMonths = rawMax === null ? null : asInt(rawMax, 'maxMonths', minMonths, 240);
  const attachExcel = cfg.attachExcel === undefined ? DEFAULTS.attachExcel : cfg.attachExcel;
  if (typeof attachExcel !== 'boolean') throw new Error(`jobs.oldPending.attachExcel must be true or false, got ${JSON.stringify(attachExcel)}`);

  if (!Array.isArray(cfg.groups) || !cfg.groups.length) throw new Error('jobs.oldPending.groups must list at least one sales person');
  const names = new Set();
  const owners = new Map();
  let everyoneGroup = null;
  const groups = cfg.groups.map((g, i) => {
    const sales = (Array.isArray(g && g.sales) ? g.sales : g && g.sales ? [g.sales] : []).map((s) => String(s).trim()).filter(Boolean);
    if (!sales.length) throw new Error(`jobs.oldPending.groups[${i}] needs "sales" (the OrdHD.SalesName values of this person, or "*" for every sales name)`);
    const everyone = sales.includes(ALL_SALES);
    if (everyone && sales.length > 1) throw new Error(`jobs.oldPending.groups[${i}]: "*" (every sales name) must be alone in "sales"`);
    const name = String((g && g.name) || (everyone ? 'All' : sales[0])).trim();
    if (names.has(name.toLowerCase())) throw new Error(`jobs.oldPending.groups: the name "${name}" is used twice`);
    names.add(name.toLowerCase());
    if (everyone) {
      if (everyoneGroup) throw new Error(`jobs.oldPending.groups: only one group can have "sales": "*" ("${everyoneGroup}" and "${name}")`);
      everyoneGroup = name;
    }
    for (const s of everyone ? [] : sales) {
      const key = s.toLowerCase();
      if (owners.has(key)) throw new Error(`jobs.oldPending.groups: the sales name "${s}" is in both "${owners.get(key)}" and "${name}"`);
      owners.set(key, name);
    }
    return { name, sales, to: g.to, cc: g.cc, bcc: g.bcc, ...(g.greeting ? { greeting: String(g.greeting) } : {}) };
  });
  return { prefixes: prefixes.map((p) => String(p).toUpperCase()), minMonths, maxMonths, attachExcel, groups };
}

// ---- The file that remembers which groups were already mailed today ----

// The groups already mailed on this date. No file or a broken file: nothing was sent yet.
function sentOn(dateThai, sentPath) {
  const parsed = readJson(sentPath);
  return parsed && parsed.date === dateThai && parsed.sent && typeof parsed.sent === 'object' ? parsed.sent : {};
}

function readSent(dateThai, sentPath = SENT_PATH) {
  return new Set(Object.keys(sentOn(dateThai, sentPath)));
}

/** Adds one group to today's list (temporary file, then rename). A new day starts a new list. Never throws: the mail is already out. */
function markSent(dateThai, name, sentPath = SENT_PATH) {
  try {
    const sent = sentOn(dateThai, sentPath);
    sent[name] = new Date().toISOString();
    writeJsonAtomic(sentPath, { date: dateThai, sent });
  } catch (err) {
    console.error(`❌ [AUTO JOBS] old pending sent file not saved, a retry may repeat the mail of ${name}: ${err.message}`);
  }
}

/**
 * @param {{ jobConfig: object, allowedDomains: string[], dateThai: string, report?: Function, test?: boolean, dryRun?: boolean,
 *           overrides?: { to?: any, cc?: any, bcc?: any }, mode?: 'schedule'|'mail'|'save'|'both', groupName?: string, sentPath?: string }} ctx
 *   Scheduled run = mode 'schedule' (the default) without test or dryRun: only that run skips a day that is not a Friday, and only that run
 *   reads and writes the sent file. groupName limits the run to one group (test script).
 *   test: the same mails, only to overrides.to (the test address), never to the groups' recipients; refused without one.
 * @returns {Promise<{ status: 'ok'|'skipped'|'dry-run', message: string, email?: object, emails?: object[], recipientLists: object, recipientResults?: object[], data?: object }>}
 *   Throws when a mail failed and the run may be retried (the groups already mailed are not mailed again).
 */
async function run({ jobConfig, allowedDomains, dateThai, report = () => {}, test = false, dryRun = false, overrides = {}, mode = 'schedule', groupName, sentPath }) {
  if (mode === 'save') return { status: 'skipped', message: 'This job has no database save', recipientLists: noRecipients() };
  const real = mode === 'schedule' && !test && !dryRun;
  // Not a Friday: nothing to do, and a config typo must not make the run retry on the other six days
  if (real && !isFriday(dateThai)) return { status: 'skipped', message: `Not a Friday (${dateThai}), no mail`, recipientLists: noRecipients() };

  const settings = readSettings(jobConfig);
  const testLists = test ? recipientsFor({ overrides, test, allowedDomains }) : null; // throws without a test address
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
      listsOf.set(g.name, testLists || recipientsFor({ jobConfig: g, overrides, allowedDomains }));
    } catch (err) {
      if (!dryRun) throw new Error(`group "${g.name}": ${err.message}`);
      listsOf.set(g.name, noRecipients());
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
    const email = orders.length ? buildEmail({ dateThai, group: g, orders, prefixes: settings.prefixes, minMonths: settings.minMonths, maxMonths: settings.maxMonths, attachExcel: settings.attachExcel }) : null;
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
    const emails = [];
    for (const e of withOrders) {
      // With attachExcel on, the files are built here too, so a dry run proves it works (a script can save them to look at)
      const attachments = settings.attachExcel ? await excelAttachments(dateThai, e.orders) : [];
      emails.push({ group: e.group.name, orders: e.orders.length, ...e.email, attachments, recipientLists: e.lists });
    }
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
      // Built inside the try: a mail that says "attached" must never go out without the file (a failure here is retried like a failed send)
      const attachments = settings.attachExcel ? await excelAttachments(dateThai, e.orders) : [];
      result = await mailService.sendMail({ ...e.lists, subject: e.email.subject, html: e.email.html, text: e.email.text, attachments, fromName: jobConfig.fromName });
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
    for (const r of recipientResultsOf(e.lists, result)) recipientResults.push({ group: e.group.name, ...r });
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

// ---- The Auto Jobs page: the Run now panel and the Preview button (read only: one SELECT, nothing sent or written) ----

const NO_BLOCK = 'Add jobs.oldPending to config/autoJobs.json first (copy the block from config/autoJobs.example.json)';

// The orders a mail sent now would hold. A database problem becomes a short message for the page; the details go to the log.
async function readForPage(dateThai, settings, what) {
  try {
    return await readOldPendingOrders({ dateThai, prefixes: settings.prefixes, minMonths: settings.minMonths, maxMonths: settings.maxMonths });
  } catch (err) {
    console.warn(`⚠️ [AUTO JOBS] old pending ${what}: ${err.message}`);
    throw new Error('Could not read the orders from the database');
  }
}

/**
 * What a mail sent now would hold, for the Run now panel. Read only: one SELECT on OrdHD / OrdDT; no Excel file is built. Never throws.
 * @returns {Promise<{ dateThai: string, nowThai: string, from: string|null, to: string|null, minMonths: number|null, prefixes: string[], orders: number,
 *   sales: { name: string, orders: number, group: string|null, excel: string|null }[],
 *   mails: { group: string, orders: number, subject: string, attachmentNames: string[], to: string[], cc: string[], bcc: string[], error: string|null }[],
 *   groupErrors: { group: string, error: string }[], error: string|null }>}
 *   sales: one row per sales name that has old pending orders now (a name without orders is left out). group null = no group owns the name, so
 *   its orders go in no mail. excel = the name of its Excel file (null without a group). The rows of one group come together (config order),
 *   then the names without a group.
 *   mails: one per group that has orders, with its recipients. groupErrors: every group whose recipients are wrong; a real send refuses to start
 *   until they are fixed (run() checks every group first). error: why there is nothing to show. Customers never appear.
 */
async function peek() {
  const now = thaiNow();
  const result = { dateThai: now.date, nowThai: now.hhmm, from: null, to: null, minMonths: null, prefixes: [], orders: 0, sales: [], mails: [], groupErrors: [], error: null };
  let config;
  let settings;
  try {
    config = loadConfig();
    if (!config.jobs[id]) throw new Error(NO_BLOCK);
    settings = readSettings(config.jobs[id]);
  } catch (err) {
    result.error = err.message;
    return result;
  }
  Object.assign(result, ageWindow(now.date, settings.minMonths, settings.maxMonths), { minMonths: settings.minMonths, prefixes: settings.prefixes });

  const lists = new Map();
  for (const g of settings.groups) {
    try {
      lists.set(g.name, recipientsFor({ jobConfig: g, allowedDomains: config.allowedDomains }));
    } catch (err) {
      result.groupErrors.push({ group: g.name, error: err.message });
    }
  }

  let found;
  try {
    found = await readForPage(now.date, settings, 'peek');
  } catch (err) {
    result.error = err.message;
    return result;
  }
  const { byGroup, unmatched } = assignToGroups(found.orders, settings.groups);
  result.orders = found.orders.length;
  for (const g of settings.groups) {
    const perName = new Map();
    for (const o of byGroup.get(g.name)) perName.set(o.sales, (perName.get(o.sales) || 0) + 1);
    for (const name of [...perName.keys()].sort()) result.sales.push({ name, orders: perName.get(name), group: g.name, excel: settings.attachExcel ? teamFileName(now.date, name || '(blank)') : null });
  }
  for (const u of unmatched) result.sales.push({ name: u.sales, orders: u.orders, group: null, excel: null });
  result.mails = settings.groups.filter((g) => byGroup.get(g.name).length).map((g) => {
    const subject = subjectOf(now.date, g.name, settings.prefixes);
    const groupLists = lists.get(g.name);
    const problem = result.groupErrors.find((e) => e.group === g.name);
    return {
      group: g.name,
      orders: byGroup.get(g.name).length,
      subject,
      attachmentNames: settings.attachExcel ? teamFiles(now.date, byGroup.get(g.name)).map((f) => f.filename) : [],
      to: groupLists ? groupLists.to : [],
      cc: groupLists ? groupLists.cc : [],
      bcc: groupLists ? groupLists.bcc : [],
      error: problem ? problem.error : null,
    };
  });
  return result;
}

/** The mail of the first group (config order) that has old pending orders now, as it would be sent (Preview button). Read only; no Excel file. */
async function preview() {
  const now = thaiNow();
  const config = loadConfig(); // a missing or broken file throws its own clear message
  if (!config.jobs[id]) throw new Error(NO_BLOCK);
  const settings = readSettings(config.jobs[id]);
  const found = await readForPage(now.date, settings, 'preview');
  const { byGroup } = assignToGroups(found.orders, settings.groups);
  const group = settings.groups.find((g) => byGroup.get(g.name).length);
  if (!group) throw new Error('No group in the config has old pending orders now, so there is no mail to show');
  const orders = byGroup.get(group.name);
  const email = buildEmail({ dateThai: now.date, group, orders, prefixes: settings.prefixes, minMonths: settings.minMonths, maxMonths: settings.maxMonths, attachExcel: settings.attachExcel });
  return { subject: email.subject, html: previewPage(email.subject, email.html), nowThai: now.hhmm, chartCount: 0, orderCount: orders.length };
}

module.exports = { SUBJECT_PREFIX, id, label, steps, runDays: [FRIDAY], run, peek, preview, buildEmail, readSettings, readSent, markSent, isFriday, ageWindow };
