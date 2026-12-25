/**
 * Checks of the Old Pending Orders job (no mail is sent, nothing is written to the database or to the data folder).
 *
 *   node scripts/test-old-pending.js         logic checks only (the mail server, the database and the config file are replaced by stubs)
 *   node scripts/test-old-pending.js --db    also reads the real old pending orders (SELECT only on OrdHD / OrdDT) and prints how many orders
 *                                              and USD each sales name has and which group of config/autoJobs.json takes them (no customer, no address)
 *                                              --day=YYYY-MM-DD  the send date (default: today, Thai time)
 * Every run here uses a temporary sent file and the scheduler a temporary state file: the real data/old-pending-sent.json is never
 * written (the last check proves it). All addresses and sales names below are made up.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ExcelJS = require('exceljs');

// Replace the mail server, the database reader and the config file BEFORE the job is loaded (the job takes them at load time)
const mail = require('../services/mailService');
const service = require('../services/oldPendingService');
const jobConfig = require('../jobs/jobConfig');
const realReadOrders = service.readOldPendingOrders;
const realLoadConfig = jobConfig.loadConfig;
const calls = { send: [], read: [] };
let ORDERS = [];
let readError = null;
let reject = () => false; // (mail) => true: the mail server rejects every address of that mail
let sendError = () => null; // (mail) => an Error thrown instead of sending
mail.sendMail = async (m) => {
  calls.send.push(m);
  const err = sendError(m);
  if (err) throw err;
  const all = [...m.to, ...m.cc, ...m.bcc];
  return reject(m) ? { accepted: [], rejected: all } : { accepted: all, rejected: [] };
};
service.readOldPendingOrders = async (args) => {
  calls.read.push(args);
  if (readError) throw readError;
  return { ...service.ageWindow(args.dateThai, args.minMonths, args.maxMonths), orders: ORDERS.map((o) => ({ ...o })) };
};
let pageConfig = null; // what loadConfig gives peek() and preview(); an Error is thrown instead
jobConfig.loadConfig = () => {
  if (pageConfig instanceof Error) throw pageConfig;
  return pageConfig;
};

const job = require('../jobs/oldPendingJob');
const { buildEmail, readSettings, isFriday, ageWindow } = job;
const { buildExcel, teamFileName } = require('../jobs/oldPendingExcel');
const { attachmentNameOf } = require('../jobs/excelFormat');
const { assignToGroups, compareOrders, addMonths } = service;
const { REPORT, FOOTER_TEXT } = require('../jobs/mailTheme');
const { todayThai, formatDayLong } = require('../jobs/thaiTime');
const { createScheduler } = require('../jobs/scheduler');
const { buildStatus } = require('../jobs/statusView');
const registry = require('../jobs/registry');

// The real sent file must look the same after the checks (size and time, or still missing)
const REAL_SENT = path.join(__dirname, '..', 'data', 'old-pending-sent.json');
const stamp = (file) => (fs.existsSync(file) ? `${fs.statSync(file).size}:${fs.statSync(file).mtimeMs}` : 'missing');
const realSentBefore = stamp(REAL_SENT);

let passed = 0;
function check(name, fn) {
  return Promise.resolve().then(fn).then(() => { passed += 1; console.log(`ok   ${name}`); }, (err) => { console.error(`FAIL ${name}: ${err.message}`); process.exitCode = 1; });
}
const reset = () => {
  calls.send.length = 0;
  calls.read.length = 0;
  readError = null;
  reject = () => false;
  sendError = () => null;
};
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'oldpending-'));
let tmpCount = 0;
const tmpSent = () => path.join(TMP, `sent-${(tmpCount += 1)}.json`); // a sent file that does not exist yet
const readJsonFile = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const argb = (colour) => `FF${colour.slice(1).toUpperCase()}`; // a mailTheme colour as Excel writes it

// Fake addresses on the company domain and made-up sales names, only for these checks
const DOMAINS = ['@clljewelry.com'];
const GROUP_A = { name: 'SalesA', sales: ['SalesA-Assistant1', 'SalesA-Assistant2'], to: ['a@clljewelry.com'], cc: ['b@clljewelry.com'], bcc: ['c@clljewelry.com'] };
const GROUP_B = { name: 'SalesB', sales: ['SalesB-Assistant1'], to: ['d@clljewelry.com'], cc: [], bcc: [] };
const GROUP_C = { name: 'SalesC', sales: ['SalesC-Assistant1'], to: ['e@clljewelry.com'] }; // no order in SAMPLE
const JOB_CFG = { enabled: true, time: '08:00', retryEveryMinutes: 5, giveUpAfterMinutes: 120, prefixes: ['BBC', 'BBQ'], minMonths: 3, maxMonths: 5, attachExcel: true, groups: [GROUP_A, GROUP_B, GROUP_C] };
const withGroups = (...groups) => ({ ...JOB_CFG, groups });
const base = { jobConfig: JOB_CFG, allowedDomains: DOMAINS };
const FRIDAY = '2026-12-18';
const SATURDAY = '2026-12-19';

// One order as services/oldPendingService.js returns it (customer = the code; the name is never read)
const order = (orderNo, sales, over = {}) => ({
  orderNo, customer: 'C001', sales, po: `PO-${orderNo}`, orderDate: '2026-08-14', dueDate: '2026-10-01', planDate: '2026-09-10', exportDate: null,
  qty: 100, balance: -20, percent: 80, amount: 50, ...over,
});
// SalesA 3 orders (two names), SalesB 2, SalesC none, and one order of a name no group owns; oldest first, as the reader sorts them
const SAMPLE = [
  order('BBC2607001', 'SalesA-Assistant1', { orderDate: '2026-07-20', customer: 'C001' }),
  order('BBQ2607002', 'SalesB-Assistant1', { orderDate: '2026-07-25', customer: 'C002' }),
  order('BBC2608003', 'SalesA-Assistant2', { customer: 'C003' }),
  order('BBC2608004', 'Someone-Else', { customer: 'C004' }),
  order('BBQ2609005', 'SalesA-Assistant1', { orderDate: '2026-09-01', customer: 'C005' }),
  order('BBQ2609006', 'SalesB-Assistant1', { orderDate: '2026-09-02', customer: 'C006' }),
];
const subject = (group, day) => `${job.SUBJECT_PREFIX} BBC/BBQ (${group}) ${day}`; // the start of the subject is the owner's to change
const rejectGroup = (name) => (m) => m.subject.includes(`(${name})`);
const MAIL = { dateThai: '2026-12-25', group: GROUP_A, prefixes: ['BBC', 'BBQ'], attachExcel: true };
// One order per Status colour edge: 91.3 and 85 green, 84.99 and 50 orange, 49.99 and 0 red
const STATUS_SAMPLE = [91.3, 85, 84.99, 50, 49.99, 0].map((percent, i) => order(`BBC260800${i}`, 'SalesA-Assistant1', { percent, customer: `C10${i}` }));
const XLSX_SAMPLE = [...STATUS_SAMPLE, order('BBC2608010', 'SalesA-Assistant1', { po: '=1+1', exportDate: '2026-12-30', planDate: null, qty: 1234.5, balance: 5 })];

async function main() {
  // ---- dates and settings ----
  await check('age window: 3 to 5 months back from the send date (maxMonths null = no upper limit)', () => {
    assert.deepStrictEqual(ageWindow('2026-12-25', 3, 5), { from: '2026-07-25', to: '2026-09-25' });
    assert.deepStrictEqual(ageWindow('2027-01-01', 3, 5), { from: '2026-08-01', to: '2026-10-01' });
    assert.deepStrictEqual(ageWindow('2026-12-25', 3, null), { from: null, to: '2026-09-25' });
  });
  await check('months: a day the target month does not have moves to its last day (leap years too)', () => {
    assert.strictEqual(addMonths('2026-05-31', -3), '2026-02-28');
    assert.strictEqual(addMonths('2028-05-31', -3), '2028-02-29');
    assert.strictEqual(addMonths('2026-12-31', -1), '2026-11-30');
    assert.strictEqual(addMonths('2027-02-15', -5), '2026-09-15', 'across a year change');
  });
  await check('Friday is computed from the Thai date alone, and the job runs on Fridays only', () => {
    assert.strictEqual(isFriday('2026-12-25'), true);
    for (const d of ['2026-12-21', '2026-12-24', '2026-12-26', '2026-12-27']) assert.strictEqual(isFriday(d), false, d);
    assert.deepStrictEqual(job.runDays, [5]);
  });
  await check('settings: the defaults (6 months, no upper limit), prefixes in capitals, a group named after its first sales name', () => {
    const s = readSettings({ groups: [{ sales: ' SalesA-Assistant1 ', to: 'a@clljewelry.com' }] });
    assert.deepStrictEqual([s.prefixes, s.minMonths, s.maxMonths], [['BBC', 'BBQ'], 6, null]);
    assert.strictEqual(s.groups[0].name, 'SalesA-Assistant1');
    assert.deepStrictEqual(s.groups[0].sales, ['SalesA-Assistant1'], 'one name as text is fine, spaces trimmed');
    assert.deepStrictEqual(readSettings({ ...JOB_CFG, prefixes: ['bbc'] }).prefixes, ['BBC']);
    assert.strictEqual(readSettings({ ...JOB_CFG, maxMonths: null }).maxMonths, null);
    assert.deepStrictEqual([readSettings({ ...JOB_CFG, maxMonths: undefined }).maxMonths, readSettings({ ...JOB_CFG, minMonths: 3, maxMonths: 5 }).maxMonths], [null, 5]);
    assert.strictEqual(readSettings(withGroups({ ...GROUP_A, greeting: 'Dear team,' })).groups[0].greeting, 'Dear team,');
    assert.deepStrictEqual(readSettings({ groups: [{ sales: '*' }] }).groups.map((g) => [g.name, g.sales]), [['All', ['*']]], '"*" without a name is the group All');
  });
  await check('settings: a mistake is refused with a clear message (a typo must not drop a sales person in silence)', () => {
    const bad = (cfg, pattern) => assert.throws(() => readSettings(cfg), pattern);
    bad({}, /groups must list at least one/);
    bad({ groups: [] }, /groups must list at least one/);
    bad({ groups: [{ name: 'X', to: 'a@clljewelry.com' }] }, /groups\[0\] needs "sales"/);
    bad({ groups: [GROUP_A, { ...GROUP_B, name: 'salesa' }] }, /the name "salesa" is used twice/);
    bad({ groups: [GROUP_A, { ...GROUP_B, sales: ['salesa-assistant1'] }] }, /"salesa-assistant1" is in both "SalesA" and "SalesB"/);
    bad({ groups: [{ name: 'X', sales: ['*', 'SalesA-Assistant1'] }] }, /groups\[0\]: "\*" \(every sales name\) must be alone/);
    bad({ groups: [{ sales: '*' }, { name: 'Y', sales: ['*'] }] }, /only one group can have "sales": "\*" \("All" and "Y"\)/);
    bad({ ...JOB_CFG, minMonths: 6, maxMonths: 5 }, /maxMonths must be a whole number from 6 to 240/);
    bad({ ...JOB_CFG, minMonths: 0 }, /minMonths must be a whole number from 1 to 120/);
    bad({ ...JOB_CFG, minMonths: 2.5 }, /minMonths must be a whole number/);
    for (const prefixes of [[], ['BB C'], 'BBC']) bad({ ...JOB_CFG, prefixes }, /prefixes must be a non-empty list/);
  });
  await check('groups: exact sales names (case ignored); a name no group owns is listed with its count, so no order drops out unseen', () => {
    const orders = [order('BBC1', 'SalesA-Assistant1'), order('BBC2', 'SALESA-ASSISTANT2'), order('BBC3', 'Someone-Else'), order('BBC4', ''), order('BBC5', 'Someone-Else'), order('BBC6', 'SalesA')];
    const { byGroup, unmatched } = assignToGroups(orders, [GROUP_A, GROUP_B]);
    assert.deepStrictEqual(byGroup.get('SalesA').map((o) => o.orderNo), ['BBC1', 'BBC2']);
    assert.deepStrictEqual(byGroup.get('SalesB'), []);
    assert.deepStrictEqual(unmatched, [{ sales: '(blank)', orders: 1 }, { sales: 'SalesA', orders: 1 }, { sales: 'Someone-Else', orders: 2 }], 'a part of a name is no match');
    assert.strictEqual(byGroup.get('SalesA').length + unmatched.reduce((n, u) => n + u.orders, 0), orders.length);
    const all = assignToGroups(orders, [GROUP_A, { name: 'All', sales: ['*'] }]);
    assert.deepStrictEqual(all.byGroup.get('SalesA').map((o) => o.orderNo), ['BBC1', 'BBC2'], 'a named group keeps its names');
    assert.deepStrictEqual(all.byGroup.get('All').map((o) => o.orderNo), ['BBC3', 'BBC4', 'BBC5', 'BBC6'], '"*" takes every other name, blank too');
    assert.deepStrictEqual(all.unmatched, []);
  });
  await check('orders: oldest order date first, the same day by order number', () => {
    const list = [order('BBC3', 'x', { orderDate: '2026-08-02' }), order('BBC2', 'x', { orderDate: '2026-08-01' }), order('BBC1', 'x', { orderDate: '2026-08-02' })];
    assert.deepStrictEqual(list.sort(compareOrders).map((o) => o.orderNo), ['BBC2', 'BBC1', 'BBC3']);
  });

  // ---- the mail ----
  await check('mail: the subject (its start, prefixes, group and day; never "FW:" or "[TEST]"), one Excel file per sales name, named like a mail of that name', () => {
    const m = buildEmail({ ...MAIL, orders: STATUS_SAMPLE });
    assert.strictEqual(m.subject, subject('SalesA', '25 December 2026'));
    assert.deepStrictEqual(m.attachmentNames, ['Old_pending_SalesA-Assistant1_25_Dec_2026.xlsx']);
    assert(!/^FW:/i.test(m.subject) && !m.subject.includes('[TEST]'));
    assert.strictEqual(attachmentNameOf('a/b\\c:d*e?f"g<h>i|j'), 'a-b-c-d-e-f-g-h-i-j.xlsx', 'no character Windows refuses in a file name');
    assert.strictEqual(teamFileName('2026-12-25', 'Sales B.-Sales B.-Helper'), 'Old_pending_Sales_B.-Sales_B.-Helper_25_Dec_2026.xlsx', 'team first, "_" for spaces');
    assert.strictEqual(teamFileName('2027-01-01', 'Sales <A>/B'), 'Old_pending_Sales_-A--B_1_Jan_2027.xlsx', 'no character Windows refuses');
  });
  await check('mail: nothing above the tables, no greeting (asked 2026-12-23 / 2026-12-24)', () => {
    const m = buildEmail({ ...MAIL, orders: STATUS_SAMPLE });
    assert(!/Dear /.test(m.html) && !/Dear /.test(m.text), 'no default greeting');
    assert(!/Please check|reply by|attached Excel/i.test(m.html) && !/Please check|reply by|attached Excel/i.test(m.text), 'no ask line');
    assert(!m.html.slice(0, m.html.indexOf('>Team: ')).includes('<p '), 'no paragraph before the first team');
    assert(m.text.startsWith('Team: '), m.text.slice(0, 40));
    const own = buildEmail({ ...MAIL, group: { ...GROUP_A, greeting: 'Dear K. A & team,' }, orders: STATUS_SAMPLE });
    assert(own.html.includes('>Dear K. A &amp; team,</p>'), 'own greeting, escaped');
    assert(own.html.indexOf('>Dear K. A &amp; team,</p>') < own.html.indexOf('>Team: ') && own.text.startsWith('Dear K. A & team,\n\nTeam: '), 'own greeting first');
  });
  // Two sales names; C009 has two orders, C004 and C009 the same amount (0.30), 0.2 + 0.1 must not show as 0.30000000000000004
  const SUM_SAMPLE = [
    order('BBC2608001', 'SalesA-Assistant2', { customer: 'C002', qty: 10, amount: 100.1 }),
    order('BBC2608002', 'SalesA-Assistant1', { customer: 'C009', qty: 5, amount: 0.2 }),
    order('BBC2608003', 'SalesA-Assistant1', { customer: 'C001', qty: 3, amount: 0.1 }),
    order('BBC2608004', 'SalesA-Assistant1', { customer: 'C009', qty: 2, amount: 0.1 }),
    order('BBC2608005', 'SalesA-Assistant1', { customer: 'C003', qty: 1000, amount: 1234.5 }),
    order('BBC2608006', 'SalesA-Assistant1', { customer: 'C004', qty: 1, amount: 0.3 }),
  ];
  await check('mail: one table per sales name ("Team: ..."), "> 6 Months" / Orders / Qty / Amount $, one row per customer code, largest amount first', () => {
    const m = buildEmail({ ...MAIL, orders: SUM_SAMPLE });
    const t1 = m.html.indexOf('>Team: SalesA-Assistant1</td>');
    const t2 = m.html.indexOf('>Team: SalesA-Assistant2</td>');
    assert(t1 > 0 && t2 > t1, 'teams by name');
    const heads = ['&gt; 6 Months', 'Orders', 'Qty', 'Amount $'].map((h) => m.html.indexOf(`white-space:nowrap;">${h}</td>`, t1));
    assert(heads.every((i, n) => i > t1 && (n === 0 || i > heads[n - 1])), 'headings in order');
    const at = ['C003', 'C004', 'C009', 'C001'].map((c) => m.html.indexOf(`>${c}</td>`));
    assert(at.every((i, n) => i > t1 && i < t2 && (n === 0 || i > at[n - 1])), 'amount high to low, the same amount by code');
    assert.strictEqual(m.html.split('>C009</td>').length - 1, 1, 'one row per customer');
    assert(/>C009<\/td><td align="center" style="[^"]*">2<\/td>/.test(m.html), 'C009 counts 2 orders');
    assert(m.html.includes('>1,000</td>') && m.html.includes('>1,234.50</td>') && m.html.includes('>0.30</td>') && m.html.includes('>100.10</td>'));
    assert(!m.html.includes('0.30000000000000004'));
  });
  await check('mail: a Total row per team right under the headings, above the customer rows (orders, qty, amount to the cent)', () => {
    const m = buildEmail({ ...MAIL, orders: SUM_SAMPLE });
    const totalCell = (align, v) => `color:${REPORT.NUMBER};border-left:1px solid ${REPORT.BORDER};text-align:${align};white-space:nowrap;">${v}</td>`;
    for (const v of ['5', '1,011', '1', '10']) assert(m.html.includes(totalCell('center', v)), `total ${v}`);
    for (const v of ['1,235.20', '100.10']) assert(m.html.includes(`color:${REPORT.NUMBER};white-space:nowrap;text-align:right;">${v}</td>`), `total ${v}`);
    assert.strictEqual(m.html.split('>$</td>').length - 1, 2 + SUM_SAMPLE.length - 1, 'a "$" cell in every Total and customer row');
    assert.strictEqual(m.html.split('white-space:nowrap;">Total</td>').length - 1, 2, 'one Total row per team');
    const t1 = m.html.indexOf('>Team: SalesA-Assistant1</td>');
    const head = m.html.indexOf('>Amount $</td>', t1);
    const total = m.html.indexOf('>Total</td>', t1);
    assert(head > t1 && total > head && m.html.indexOf('>C003</td>', t1) > total, 'headings, Total, then the customers');
  });
  await check('mail: colours and weights as in the Approve Date mail, one font size per kind of row (the sizes are the owner\'s to change)', () => {
    const m = buildEmail({ ...MAIL, orders: SUM_SAMPLE });
    const html = m.html.replace(/(font-size|line-height):\d+px/g, '$1:Npx');
    assert(html.includes(`font-size:Npx;font-weight:bold;line-height:1.3;color:${REPORT.HEADING_TEXT};">Team: SalesA-Assistant1</td>`), 'team bar');
    assert(html.includes(`font-size:Npx;line-height:Npx;font-weight:bold;color:${REPORT.TEXT};text-align:left;white-space:nowrap;">&gt; 6 Months</td>`), 'heading');
    assert(html.includes(`font-size:Npx;font-weight:normal;border-bottom:1px solid ${REPORT.ROW_RULE};color:${REPORT.ROW_TEXT};text-align:left;white-space:nowrap;">C009</td>`), 'customer code');
    assert(html.includes(`font-size:Npx;font-weight:normal;color:${REPORT.ROW_TEXT};white-space:nowrap;text-align:right;">1,234.50</td>`), 'number');
    assert(html.includes(`font-size:Npx;font-weight:bold;border-bottom:2px solid ${REPORT.BORDER};background:${REPORT.TOTAL_ROW_BG};color:${REPORT.HEADING};text-align:left;white-space:nowrap;">Total</td>`), 'Total label');
    const sizes = (pattern) => new Set([...m.html.matchAll(pattern)].map((x) => x[1])).size;
    assert.strictEqual(sizes(/font-size:(\d+)px;font-weight:normal;/g), 1, 'every cell of the customer rows, the "$" too');
    assert.strictEqual(sizes(/font-size:(\d+)px;font-weight:bold;(?!line-height)/g), 1, 'every cell of the Total rows, the "$" too');
    assert(!m.html.includes('undefined'), 'every colour the mail asks mailTheme.js for exists');
    for (const no of SUM_SAMPLE.map((o) => o.orderNo)) assert(!m.html.includes(no), no);
    assert(!m.html.includes('PO-') && !m.html.includes('14/08/26') && !m.html.includes('Balance'));
    for (const colour of [REPORT.STATUS_GOOD, REPORT.STATUS_WARN, REPORT.STATUS_BAD]) assert(!m.html.includes(`bgcolor="${colour}"`));
  });
  await check('mail: the column widths stand on the heading cells too and add up to the table width (classic Outlook does not follow <col>)', () => {
    const m = buildEmail({ ...MAIL, orders: SUM_SAMPLE });
    const widths = (html, pattern) => [...html.matchAll(pattern)].map((x) => Number(x[1]));
    const cols = widths(m.html.match(/<colgroup>.*?<\/colgroup>/)[0], /width="(\d+)"/g);
    assert.strictEqual(cols.length, 4);
    assert.deepStrictEqual(widths(m.html, /<td width="(\d+)"/g), [...cols, ...cols], 'the headings of both teams');
    assert.deepStrictEqual(new Set(widths(m.html, /<table role="presentation" width="(\d+)" /g)), new Set([cols.reduce((x, y) => x + y, 0)]));
  });
  await check('mail: the plain-text version has the same teams, rows and totals', () => {
    const m = buildEmail({ ...MAIL, orders: SUM_SAMPLE });
    assert(m.text.includes([
      'Team: SalesA-Assistant1', 'Excel file: Old_pending_SalesA-Assistant1_25_Dec_2026.xlsx', '> 6 Months | Orders | Qty | Amount $', 'Total | 5 | 1,011 | $1,235.20', 'C003 | 1 | 1,000 | $1,234.50', 'C004 | 1 | 1 | $0.30', 'C009 | 2 | 7 | $0.30', 'C001 | 1 | 3 | $0.10', '',
      'Team: SalesA-Assistant2', 'Excel file: Old_pending_SalesA-Assistant2_25_Dec_2026.xlsx', '> 6 Months | Orders | Qty | Amount $', 'Total | 1 | 10 | $100.10', 'C002 | 1 | 10 | $100.10', '',
    ].join('\n')));
    assert(m.text.endsWith(FOOTER_TEXT));
  });
  await check('mail: the heading over the customer codes follows the age the orders were read with (both limits: "3-5 Months")', () => {
    const m = buildEmail({ ...MAIL, orders: SUM_SAMPLE, minMonths: 3, maxMonths: 5 });
    assert(m.html.includes('>3-5 Months</td>') && m.text.includes('\n3-5 Months | Orders | Qty | Amount $\n'));
    assert(!m.html.includes('6 Months') && !m.html.includes('>Cust</td>'));
  });
  await check('mail: Outlook-safe (tables and inline styles only), text escaped, customers by code only, a blank code shows "(blank)"', () => {
    const m = buildEmail({ ...MAIL, orders: [order('BBC2608001', 'Sales <A>', { customer: 'C<1>&' }), order('BBC2608002', 'Sales <A>', { customer: '' })] });
    assert(!/<script|<style|<img|<link|class=|display:\s*(flex|grid)/i.test(m.html));
    assert(m.html.includes('<table') && m.html.includes('style="'));
    assert(m.html.includes('>Team: Sales &lt;A&gt;</td>') && m.html.includes('>C&lt;1&gt;&amp;</td>') && m.html.includes('>(blank)</td>'));
  });

  await check('mail: without attachExcel (the default) no "Excel file:" line and no file name, only the tables', () => {
    const m = buildEmail({ ...MAIL, attachExcel: undefined, orders: SUM_SAMPLE });
    assert(!/Excel|xlsx/i.test(m.html) && !/Excel|xlsx/i.test(m.text));
    assert.deepStrictEqual(m.attachmentNames, []);
    assert(m.text.startsWith('Team: SalesA-Assistant1\n> 6 Months | Orders'), m.text.slice(0, 60));
    assert.strictEqual(readSettings({ groups: [{ sales: '*' }] }).attachExcel, false);
    assert.throws(() => readSettings({ ...JOB_CFG, attachExcel: 'yes' }), /attachExcel must be true or false/);
  });

  // ---- the Excel file ----
  const sheetOf = async (orders) => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await buildExcel(orders));
    return { wb, ws: wb.getWorksheet('Old pending orders') };
  };
  const last = XLSX_SAMPLE.length + 1; // the sheet row of the last order
  await check('Excel: one sheet, the headings of the order list, one row per order (oldest first), then a Total row', async () => {
    const { wb, ws } = await sheetOf(XLSX_SAMPLE);
    assert.strictEqual(wb.worksheets.length, 1);
    assert.deepStrictEqual(ws.getRow(1).values.slice(1), ['Order', 'Cust', 'Sales', 'PO', 'Date', 'Due', 'Plan', 'Export', 'Qty', 'Balance', 'Status']);
    assert.strictEqual(ws.rowCount, XLSX_SAMPLE.length + 2);
    XLSX_SAMPLE.forEach((o, i) => assert.deepStrictEqual([1, 2, 3, 4].map((c) => ws.getCell(i + 2, c).value), [o.orderNo, o.customer, o.sales, o.po]));
  });
  await check('Excel: real dates (blank when missing), numbers with their formats, a PO that starts with "=" stays text', async () => {
    const { ws } = await sheetOf(XLSX_SAMPLE);
    const day = (r, c) => {
      const v = ws.getCell(r, c).value;
      return v instanceof Date ? v.toISOString().slice(0, 10) : v;
    };
    assert.deepStrictEqual([5, 6, 7, 8].map((c) => day(2, c)), ['2026-08-14', '2026-10-01', '2026-09-10', null]);
    assert.deepStrictEqual([day(last, 7), day(last, 8)], [null, '2026-12-30']);
    assert.strictEqual(ws.getCell(2, 5).numFmt, 'dd/mm/yy');
    assert.deepStrictEqual([ws.getCell(last, 9).value, ws.getCell(2, 10).value, ws.getCell(2, 11).value], [1234.5, -20, 0.913]);
    assert.deepStrictEqual([9, 10, 11].map((c) => ws.getCell(2, c).numFmt), ['#,##0', '#,##0', '0%']);
    assert.strictEqual(ws.getCell(last, 4).value, '=1+1', 'never a formula');
  });
  await check('Excel: Status colours of the legacy form, a negative Balance in red, the heading row frozen, the filter on the order rows only', async () => {
    const { ws } = await sheetOf(XLSX_SAMPLE);
    const fills = STATUS_SAMPLE.map((_, i) => ws.getCell(i + 2, 11).fill.fgColor.argb);
    assert.deepStrictEqual(fills, [REPORT.STATUS_GOOD, REPORT.STATUS_GOOD, REPORT.STATUS_WARN, REPORT.STATUS_WARN, REPORT.STATUS_BAD, REPORT.STATUS_BAD].map(argb));
    assert.strictEqual(ws.getCell(2, 10).font.color.argb, argb(REPORT.ALERT));
    assert.strictEqual(ws.getCell(last, 10).font.color.argb, argb(REPORT.TEXT), 'a positive balance stays normal');
    assert.deepStrictEqual([ws.views[0].state, ws.views[0].ySplit], ['frozen', 1]);
    const af = ws.autoFilter;
    const range = typeof af === 'string' ? af : `${af.from.row}:${af.from.column}-${af.to.row}:${af.to.column}`;
    assert(range === `A1:K${last}` || range === `1:1-${last}:11`, `filter ${range}`);
  });
  await check('Excel: the Total row adds up the order rows with SUBTOTAL (it follows the filter), the numbers saved too', async () => {
    const { ws } = await sheetOf(XLSX_SAMPLE);
    const t = last + 1;
    assert.strictEqual(ws.getCell(t, 1).value.formula, `"Total "&SUBTOTAL(103,A2:A${last})&" order(s)"`);
    assert.strictEqual(ws.getCell(t, 1).value.result, `Total ${XLSX_SAMPLE.length} order(s)`);
    assert.deepStrictEqual([ws.getCell(t, 9).value.formula, ws.getCell(t, 9).value.result], [`SUBTOTAL(109,I2:I${last})`, 1834.5]);
    assert.deepStrictEqual([ws.getCell(t, 10).value.formula, ws.getCell(t, 10).value.result], [`SUBTOTAL(109,J2:J${last})`, -115]);
  });
  await check('Excel: an empty list is refused (the job never builds a file for a group without orders)', async () => {
    await assert.rejects(() => buildExcel([]), /at least one order/);
  });

  // ---- run(): the scheduled run, the buttons, the test mail and the dry run ----
  await check('run: a scheduled Friday sends one mail per group that has orders, each to its own recipients with its Excel file', async () => {
    reset();
    ORDERS = SAMPLE;
    const sentPath = tmpSent();
    const steps = [];
    const r = await job.run({ ...base, dateThai: FRIDAY, sentPath, report: (k, s) => steps.push(`${k}:${s}`) });
    assert.strictEqual(r.status, 'ok');
    assert.deepStrictEqual(calls.read, [{ dateThai: FRIDAY, prefixes: ['BBC', 'BBQ'], minMonths: 3, maxMonths: 5 }]);
    assert.deepStrictEqual(calls.send.map((m) => m.subject), [subject('SalesA', '18 December 2026'), subject('SalesB', '18 December 2026')]);
    const [a, b] = calls.send;
    assert.deepStrictEqual([a.to, a.cc, a.bcc], [['a@clljewelry.com'], ['b@clljewelry.com'], ['c@clljewelry.com']]);
    assert.deepStrictEqual([b.to, b.cc, b.bcc], [['d@clljewelry.com'], [], []]);
    assert(a.html.includes('>C001</td>') && a.html.includes('>C005</td>') && !a.html.includes('>C002</td>'), 'each mail holds only its own orders');
    assert(a.html.includes('>3-5 Months</td>'), 'the heading shows the age of the config');
    assert.deepStrictEqual(a.attachments.map((f) => f.filename), ['Old_pending_SalesA-Assistant1_18_Dec_2026.xlsx', 'Old_pending_SalesA-Assistant2_18_Dec_2026.xlsx'], 'one Excel file per sales name');
    assert.deepStrictEqual(b.attachments.map((f) => f.filename), ['Old_pending_SalesB-Assistant1_18_Dec_2026.xlsx']);
    for (const m of calls.send) {
      for (const f of m.attachments) {
        assert.strictEqual(f.contentType, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        assert(Buffer.isBuffer(f.content) && f.content.subarray(0, 2).toString() === 'PK', 'an xlsx (zip) file');
      }
      assert(m.html && m.text, 'html and plain text');
    }
    assert.deepStrictEqual(steps, ['read:active', 'read:done', 'send:active', 'send:done', 'accepted:done']);
    assert.deepStrictEqual(r.recipientResults.map((x) => `${x.group} ${x.field} ${x.address} ${x.result}`), [
      'SalesA to a@clljewelry.com accepted', 'SalesA cc b@clljewelry.com accepted', 'SalesA bcc c@clljewelry.com accepted', 'SalesB to d@clljewelry.com accepted',
    ]);
    assert.deepStrictEqual(r.data.window, { from: '2026-07-18', to: '2026-09-18' });
    assert.deepStrictEqual(r.data.groups, [{ name: 'SalesA', orders: 3, mail: 'to send' }, { name: 'SalesB', orders: 2, mail: 'to send' }, { name: 'SalesC', orders: 0, mail: 'none' }]);
    assert.deepStrictEqual(r.data.unmatched, [{ sales: 'Someone-Else', orders: 1 }]);
    assert.strictEqual(r.message, '2 mail(s): SalesA 3, SalesB 2 | sales names with no group: Someone-Else (1)');
    const file = readJsonFile(sentPath);
    assert.deepStrictEqual([file.date, Object.keys(file.sent)], [FRIDAY, ['SalesA', 'SalesB']]);
  });
  await check('run: a retry after a failed group sends only the groups still missing; a new Friday mails everyone again', async () => {
    reset();
    ORDERS = SAMPLE;
    const sentPath = tmpSent();
    reject = rejectGroup('SalesB');
    const steps = [];
    await assert.rejects(job.run({ ...base, dateThai: FRIDAY, sentPath, report: (k, s) => steps.push(`${k}:${s}`) }),
      /Old pending mail failed for SalesB: mail server rejected every address \(d@clljewelry\.com\) \(already mailed: SalesA\)/);
    assert.deepStrictEqual(steps, ['read:active', 'read:done', 'send:active', 'send:done', 'accepted:failed']);
    assert.deepStrictEqual(Object.keys(readJsonFile(sentPath).sent), ['SalesA'], 'only the group the server took');
    reset();
    const retry = await job.run({ ...base, dateThai: FRIDAY, sentPath });
    assert.strictEqual(retry.status, 'ok');
    assert.deepStrictEqual(calls.send.map((m) => m.to), [['d@clljewelry.com']], 'SalesA is not mailed twice');
    assert.deepStrictEqual(retry.data.groups.map((g) => g.mail), ['already sent', 'to send', 'none']);
    reset();
    const third = await job.run({ ...base, dateThai: FRIDAY, sentPath });
    assert.strictEqual(third.status, 'skipped');
    assert(third.message.startsWith('every mail of today was already sent, no mail'), third.message);
    assert.strictEqual(calls.send.length, 0);
    const next = await job.run({ ...base, dateThai: '2027-01-01', sentPath });
    assert.strictEqual(next.status, 'ok');
    assert.strictEqual(calls.send.length, 2);
    const file = readJsonFile(sentPath);
    assert.deepStrictEqual([file.date, Object.keys(file.sent)], ['2027-01-01', ['SalesA', 'SalesB']]);
  });
  await check('run: a send error (not a rejection) fails only that group, the others are marked as sent', async () => {
    reset();
    ORDERS = SAMPLE;
    const sentPath = tmpSent();
    sendError = (m) => (m.subject.includes('(SalesA)') ? new Error('Connection timeout') : null);
    await assert.rejects(job.run({ ...base, dateThai: FRIDAY, sentPath }), /Old pending mail failed for SalesA: Connection timeout \(already mailed: SalesB\)/);
    assert.deepStrictEqual(Object.keys(readJsonFile(sentPath).sent), ['SalesB']);
  });
  await check('run: the mail server rejecting every group is a failure and nothing is marked as sent', async () => {
    reset();
    ORDERS = SAMPLE;
    const sentPath = tmpSent();
    reject = () => true;
    const steps = [];
    await assert.rejects(job.run({ ...base, dateThai: FRIDAY, sentPath, report: (k, s) => steps.push(`${k}:${s}`) }), /failed for SalesA: .*; SalesB: /);
    assert.deepStrictEqual(steps.slice(-2), ['send:failed', 'accepted:failed']);
    assert(!fs.existsSync(sentPath));
  });
  await check('run: a scheduled run on a day that is not a Friday is skipped: nothing read or sent, even with a config mistake', async () => {
    reset();
    ORDERS = SAMPLE;
    for (const jobCfg of [JOB_CFG, { ...JOB_CFG, groups: [] }, withGroups({ ...GROUP_A, to: ['x@gmail.com'] })]) {
      const r = await job.run({ jobConfig: jobCfg, allowedDomains: DOMAINS, dateThai: SATURDAY, sentPath: tmpSent() });
      assert.deepStrictEqual([r.status, r.message], ['skipped', 'Not a Friday (2026-12-19), no mail']);
    }
    assert.strictEqual(calls.read.length + calls.send.length, 0);
    await assert.rejects(job.run({ ...base, jobConfig: { ...JOB_CFG, groups: [] }, dateThai: FRIDAY, sentPath: tmpSent() }), /groups must list at least one/, 'on a Friday the mistake fails the run');
  });
  await check('run: one group with a wrong or empty "to" stops the whole run before anything is read or sent', async () => {
    reset();
    ORDERS = SAMPLE;
    await assert.rejects(job.run({ ...base, jobConfig: withGroups(GROUP_A, { ...GROUP_B, to: ['x@gmail.com'] }), dateThai: FRIDAY, sentPath: tmpSent() }),
      /group "SalesB": "to" address "x@gmail\.com" is outside the allowed domains/);
    await assert.rejects(job.run({ ...base, jobConfig: withGroups(GROUP_A, { ...GROUP_C, to: [] }), dateThai: FRIDAY, sentPath: tmpSent() }),
      /group "SalesC": At least one "to" address is required/, 'also a group that has no orders');
    assert.strictEqual(calls.read.length + calls.send.length, 0);
  });
  await check('run: a Friday without old pending orders, or only orders of names without a group, sends and writes nothing', async () => {
    reset();
    ORDERS = [];
    const sentPath = tmpSent();
    const none = await job.run({ ...base, dateThai: FRIDAY, sentPath });
    assert.deepStrictEqual([none.status, none.message], ['skipped', 'no old pending orders for any of the 3 group(s), no mail']);
    ORDERS = [order('BBC2608004', 'Someone-Else')];
    const loose = await job.run({ ...base, dateThai: FRIDAY, sentPath });
    assert.deepStrictEqual([loose.status, loose.message], ['skipped', 'no old pending orders for any of the 3 group(s), no mail | sales names with no group: Someone-Else (1)']);
    assert.strictEqual(calls.send.length, 0);
    assert(!fs.existsSync(sentPath));
  });
  await check('run: the manual send (mode "mail") works on any day, mails every group again and neither reads nor writes the sent file', async () => {
    const sentPath = tmpSent();
    fs.writeFileSync(sentPath, JSON.stringify({ date: FRIDAY, sent: { SalesA: 'x', SalesB: 'x' } }));
    const before = fs.readFileSync(sentPath, 'utf8');
    for (const dateThai of [SATURDAY, FRIDAY]) {
      reset();
      ORDERS = SAMPLE;
      const r = await job.run({ ...base, dateThai, mode: 'mail', sentPath });
      assert.strictEqual(r.status, 'ok', dateThai);
      assert.strictEqual(calls.send.length, 2, `${dateThai}: both groups, even when the file says the Friday mail went out`);
    }
    assert.strictEqual(fs.readFileSync(sentPath, 'utf8'), before);
  });
  await check('run: a test mail is the same mail, only to the test address (cc and bcc empty), on any day, and writes nothing', async () => {
    reset();
    ORDERS = SAMPLE;
    const sentPath = tmpSent();
    await assert.rejects(job.run({ ...base, dateThai: SATURDAY, test: true, sentPath }), /test address/, 'no test address: refused');
    const t = await job.run({ ...base, dateThai: SATURDAY, test: true, overrides: { to: 'tester@clljewelry.com', cc: 'b@clljewelry.com' }, sentPath });
    assert.strictEqual(t.status, 'ok');
    assert.deepStrictEqual(calls.send.map((m) => [m.subject, m.to, m.cc, m.bcc]), [
      [subject('SalesA', '19 December 2026'), ['tester@clljewelry.com'], [], []],
      [subject('SalesB', '19 December 2026'), ['tester@clljewelry.com'], [], []],
    ]);
    assert.deepStrictEqual(calls.send.map((m) => m.attachments.length), [2, 1], 'with the Excel files');
    assert(!fs.existsSync(sentPath), 'a test writes no sent file');
  });
  await check('run: a dry run builds every mail and its Excel file, sends and writes nothing, and reports a wrong address instead of failing', async () => {
    reset();
    ORDERS = SAMPLE;
    const sentPath = tmpSent();
    const r = await job.run({ ...base, jobConfig: withGroups(GROUP_A, { ...GROUP_B, to: ['x@gmail.com'] }, GROUP_C), dateThai: FRIDAY, dryRun: true, sentPath });
    assert.strictEqual(r.status, 'dry-run');
    assert.deepStrictEqual(r.emails.map((e) => [e.group, e.orders, e.attachments.length, JSON.stringify(e.attachments.map((f) => f.filename)) === JSON.stringify(e.attachmentNames)]), [['SalesA', 3, 2, true], ['SalesB', 2, 1, true]]);
    assert(r.emails.every((e) => e.attachments.every((f) => f.content.subarray(0, 2).toString() === 'PK')));
    assert.deepStrictEqual(r.emails[1].recipientLists, { to: [], cc: [], bcc: [] }, 'the wrong group has no recipients');
    assert(r.data.warnings[0].startsWith('group "SalesB": "to" address "x@gmail.com" is outside'), r.data.warnings[0]);
    assert(r.message.startsWith('2 mail(s), 6 order(s) (not sent)'), r.message);
    assert.strictEqual(calls.send.length, 0);
    assert(!fs.existsSync(sentPath));
  });
  await check('run: the "save" action is refused (this job has no database save), nothing read or sent', async () => {
    reset();
    ORDERS = SAMPLE;
    const r = await job.run({ ...base, dateThai: FRIDAY, mode: 'save', sentPath: tmpSent() });
    assert.deepStrictEqual([r.status, r.message], ['skipped', 'This job has no database save']);
    assert.strictEqual(calls.read.length + calls.send.length, 0);
  });
  await check('run: when the Excel file cannot be built no mail goes out (a mail that says "attached" never goes without it), the run fails for a retry', async () => {
    reset();
    ORDERS = SAMPLE;
    const sentPath = tmpSent();
    const realWorkbook = ExcelJS.Workbook;
    ExcelJS.Workbook = class {
      constructor() { throw new Error('Excel library broken'); }
    };
    try {
      await assert.rejects(job.run({ ...base, dateThai: FRIDAY, sentPath }), /failed for SalesA: Excel library broken; SalesB: Excel library broken/);
    } finally {
      ExcelJS.Workbook = realWorkbook;
    }
    assert.strictEqual(calls.send.length, 0);
    assert(!fs.existsSync(sentPath));
  });
  await check('run: without attachExcel the mail goes out with no file, none is built (even with a broken Excel library), and the panel lists none', async () => {
    reset();
    ORDERS = SAMPLE;
    const off = { ...JOB_CFG, attachExcel: false };
    const realWorkbook = ExcelJS.Workbook;
    ExcelJS.Workbook = class {
      constructor() { throw new Error('Excel library broken'); }
    };
    try {
      const r = await job.run({ ...base, jobConfig: off, dateThai: FRIDAY, sentPath: tmpSent() });
      assert.strictEqual(r.status, 'ok');
      const dry = await job.run({ ...base, jobConfig: off, dateThai: FRIDAY, dryRun: true, sentPath: tmpSent() });
      assert(dry.emails.every((e) => e.attachments.length === 0 && e.attachmentNames.length === 0));
    } finally {
      ExcelJS.Workbook = realWorkbook;
    }
    assert.deepStrictEqual(calls.send.map((m) => m.attachments), [[], []]);
    pageConfig = { allowedDomains: DOMAINS, jobs: { oldPending: off } };
    const p = await job.peek();
    assert(p.sales.every((s) => s.excel === null) && p.mails.every((m) => m.attachmentNames.length === 0));
  });
  await check('run: groupName limits the run to one group (case ignored); an unknown name is refused', async () => {
    reset();
    ORDERS = SAMPLE;
    const r = await job.run({ ...base, dateThai: FRIDAY, mode: 'mail', groupName: 'salesb', sentPath: tmpSent() });
    assert.strictEqual(r.status, 'ok');
    assert.deepStrictEqual(calls.send.map((m) => m.to), [['d@clljewelry.com']]);
    await assert.rejects(job.run({ ...base, dateThai: FRIDAY, mode: 'mail', groupName: 'Nobody', sentPath: tmpSent() }), /No group named "Nobody"/);
  });
  await check('run: a database error fails the "Read orders" step and nothing is sent (the scheduler retries)', async () => {
    reset();
    ORDERS = SAMPLE;
    readError = new Error('The database is busy right now');
    const steps = [];
    await assert.rejects(job.run({ ...base, dateThai: FRIDAY, sentPath: tmpSent(), report: (k, s) => steps.push(`${k}:${s}`) }), /database is busy/);
    assert.deepStrictEqual(steps, ['read:active']);
    assert.strictEqual(calls.send.length, 0);
  });

  // ---- the real scheduler with a fake clock; the job copy below gives every run a temporary sent file ----
  const statePath = path.join(TMP, 'state.json');
  const schedSent = path.join(TMP, 'scheduled-sent.json');
  const scheduled = { ...job, run: (ctx) => job.run({ ...ctx, sentPath: schedSent }) };
  let schedCfg = { allowedDomains: DOMAINS, jobs: { oldPending: JOB_CFG } };
  let nowMs = Date.parse('2026-12-17T01:00:30Z'); // Thursday 08:00 Thai
  const silent = { log() {}, error() {} };
  const scheduler = createScheduler({ jobs: { oldPending: scheduled }, readConfig: () => schedCfg, statePath, clock: () => new Date(nowMs), log: silent, isEnabled: () => true });
  const at = (iso) => { nowMs = Date.parse(iso); };
  await check('scheduler: Thursday 08:00 does not wake the job; Friday sends once at 08:00 and not again; Saturday does not wake it', async () => {
    reset();
    ORDERS = SAMPLE;
    const before = JSON.stringify(scheduler.getState());
    await scheduler.tick();
    assert.strictEqual(calls.read.length + calls.send.length, 0);
    assert.strictEqual(JSON.stringify(scheduler.getState()), before, 'no state change on a day that is not a Friday');
    at('2026-12-18T00:59:00Z'); await scheduler.tick(); // Friday 07:59 Thai
    assert.strictEqual(calls.send.length, 0);
    at('2026-12-18T01:00:30Z'); await scheduler.tick(); await scheduler.tick();
    assert.strictEqual(calls.send.length, 2, 'SalesA and SalesB, once each');
    assert.strictEqual(scheduler.getState().jobs.oldPending.status, 'ok');
    assert.deepStrictEqual(Object.keys(readJsonFile(schedSent).sent), ['SalesA', 'SalesB']);
    reset();
    const friday = JSON.stringify(scheduler.getState());
    at('2026-12-19T01:00:30Z'); await scheduler.tick(); // Saturday 08:00 Thai
    assert.strictEqual(calls.read.length + calls.send.length, 0);
    assert.strictEqual(JSON.stringify(scheduler.getState()), friday);
  });
  await check('scheduler: a failed group retries after 5 minutes and only that group is sent again', async () => {
    reset();
    ORDERS = SAMPLE;
    reject = rejectGroup('SalesB');
    at('2027-01-01T01:00:30Z'); await scheduler.tick(); // Friday 08:00 Thai
    assert.strictEqual(scheduler.getState().jobs.oldPending.status, 'retrying');
    reject = () => false;
    at('2027-01-01T01:03:00Z'); await scheduler.tick();
    assert.strictEqual(calls.send.length, 2, 'no retry before 5 minutes');
    at('2027-01-01T01:06:00Z'); await scheduler.tick();
    assert.strictEqual(scheduler.getState().jobs.oldPending.status, 'ok');
    assert.strictEqual(scheduler.getState().jobs.oldPending.attempts, 2);
    assert.deepStrictEqual(calls.send.map((m) => m.to[0]), ['a@clljewelry.com', 'd@clljewelry.com', 'd@clljewelry.com'], 'SalesA once, SalesB again');
  });
  await check('scheduler: turned off in the config ("enabled": false) sends nothing on a Friday', async () => {
    reset();
    ORDERS = SAMPLE;
    schedCfg = { allowedDomains: DOMAINS, jobs: { oldPending: { ...JOB_CFG, enabled: false } } };
    at('2027-01-08T01:00:30Z'); await scheduler.tick(); await scheduler.tick();
    assert.strictEqual(calls.read.length + calls.send.length, 0);
    schedCfg = { allowedDomains: DOMAINS, jobs: { oldPending: JOB_CFG } };
  });
  await check('status view: off shows "Turned off"; on, a day that is not a Friday shows "Runs on Fridays only" and the next Friday 08:00', () => {
    const empty = { jobs: {}, history: [] };
    const view = (jobCfg, iso) => buildStatus({ config: { allowedDomains: DOMAINS, jobs: { oldPending: jobCfg } }, configError: null, state: empty, jobs: { oldPending: job }, schedulerEnabled: true, nowMs: Date.parse(iso) }).jobs[0];
    const off = view({ ...JOB_CFG, enabled: false }, '2026-12-21T05:00:00Z');
    assert.deepStrictEqual([off.status, off.message], ['disabled', 'Turned off in config/autoJobs.json']);
    const monday = view(JOB_CFG, '2026-12-21T05:00:00Z'); // Monday 12:00 Thai
    assert.deepStrictEqual([monday.status, monday.message, monday.nextAt, monday.times], ['idle', 'Runs on Fridays only', '2026-12-25T01:00:00.000Z', ['08:00']]);
    assert.strictEqual(view(JOB_CFG, '2026-12-25T00:30:00Z').status, 'waiting', 'Friday 07:30 Thai: waiting for 08:00');
  });
  await check('registry: the job is listed with its steps and the Run now panel functions', () => {
    assert.strictEqual(registry.oldPending, job);
    assert.deepStrictEqual([job.id, job.label], ['oldPending', 'Old Pending Orders Mail']);
    assert.deepStrictEqual(job.steps.map((s) => s.key), ['read', 'send', 'accepted']);
    assert(typeof job.peek === 'function' && typeof job.preview === 'function');
  });
  await check('run: a group with "sales": "*" gets every name no other group lists, in one mail; each Excel file holds only the orders of its own name', async () => {
    reset();
    ORDERS = SAMPLE;
    const r = await job.run({ ...base, jobConfig: withGroups(GROUP_B, { name: 'All', sales: '*', to: ['z@clljewelry.com'] }), dateThai: FRIDAY, dryRun: true, sentPath: tmpSent() });
    assert.deepStrictEqual(r.emails.map((e) => [e.group, e.orders]), [['SalesB', 2], ['All', 4]]);
    assert.deepStrictEqual(r.data.unmatched, []);
    const all = r.emails[1];
    assert.deepStrictEqual(all.attachments.map((f) => f.filename), ['Old_pending_SalesA-Assistant1_18_Dec_2026.xlsx', 'Old_pending_SalesA-Assistant2_18_Dec_2026.xlsx', 'Old_pending_Someone-Else_18_Dec_2026.xlsx']);
    const inFile = [];
    for (const f of all.attachments) {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(f.content);
      const ws = wb.worksheets[0];
      const rows = [];
      for (let row = 2; row < ws.rowCount; row += 1) rows.push(`${ws.getCell(row, 1).value} ${ws.getCell(row, 3).value}`);
      inFile.push(rows);
    }
    assert.deepStrictEqual(inFile, [
      ['BBC2607001 SalesA-Assistant1', 'BBQ2609005 SalesA-Assistant1'],
      ['BBC2608003 SalesA-Assistant2'],
      ['BBC2608004 Someone-Else'],
    ]);
    const team = all.html.indexOf('>Team: SalesA-Assistant2</td>');
    assert(team > 0 && all.html.indexOf('>Excel file: Old_pending_SalesA-Assistant2_18_Dec_2026.xlsx</td>') > team, 'the file name under its team bar');
    assert(all.text.includes('Team: Someone-Else\nExcel file: Old_pending_Someone-Else_18_Dec_2026.xlsx\n'));
  });

  // ---- the Auto Jobs page: peek() and preview() read the config through loadConfig (stubbed above) and use today's Thai date ----
  const PAGE_CFG = { allowedDomains: DOMAINS, jobs: { oldPending: JOB_CFG } };
  await check('peek: one row per sales name that has orders (group order, names sorted), then the names without a group; no customer', async () => {
    reset();
    ORDERS = SAMPLE;
    pageConfig = PAGE_CFG;
    const p = await job.peek();
    assert.strictEqual(p.error, null);
    assert.deepStrictEqual({ from: p.from, to: p.to }, ageWindow(p.dateThai, 3, 5));
    assert.deepStrictEqual([p.minMonths, p.prefixes, p.orders], [3, ['BBC', 'BBQ'], 6]);
    const day = formatDayLong(p.dateThai);
    const file = (n) => teamFileName(p.dateThai, n);
    assert.deepStrictEqual(p.sales, [
      { name: 'SalesA-Assistant1', orders: 2, group: 'SalesA', excel: file('SalesA-Assistant1') },
      { name: 'SalesA-Assistant2', orders: 1, group: 'SalesA', excel: file('SalesA-Assistant2') },
      { name: 'SalesB-Assistant1', orders: 2, group: 'SalesB', excel: file('SalesB-Assistant1') },
      { name: 'Someone-Else', orders: 1, group: null, excel: null },
    ], 'SalesC has no orders, so no row');
    assert.deepStrictEqual(p.mails.map((m) => [m.group, m.orders, m.subject, m.attachmentNames, m.to, m.cc, m.bcc, m.error]), [
      ['SalesA', 3, subject('SalesA', day), [file('SalesA-Assistant1'), file('SalesA-Assistant2')], ['a@clljewelry.com'], ['b@clljewelry.com'], ['c@clljewelry.com'], null],
      ['SalesB', 2, subject('SalesB', day), [file('SalesB-Assistant1')], ['d@clljewelry.com'], [], [], null],
    ]);
    assert.deepStrictEqual(p.groupErrors, []);
    const json = JSON.stringify(p);
    assert(SAMPLE.every((o) => !json.includes(o.customer) && !json.includes(o.orderNo)), 'no customer and no order number in the panel data');
    assert.deepStrictEqual(calls.read.map((r) => r.dateThai), [p.dateThai]);
    assert.strictEqual(calls.send.length, 0);
  });
  await check('peek: a wrong address shows on its mail and in groupErrors, also for a group without orders (a real send would refuse)', async () => {
    reset();
    ORDERS = SAMPLE;
    pageConfig = { allowedDomains: DOMAINS, jobs: { oldPending: withGroups(GROUP_A, { ...GROUP_B, to: ['x@gmail.com'] }, { ...GROUP_C, to: [] }) } };
    const p = await job.peek();
    assert.deepStrictEqual(p.groupErrors.map((e) => e.group), ['SalesB', 'SalesC']);
    assert.deepStrictEqual(p.mails.map((m) => [m.group, m.to.length, Boolean(m.error)]), [['SalesA', 1, false], ['SalesB', 0, true]]);
  });
  await check('peek: never throws: no block, a config mistake, a broken file or a database error each give one message', async () => {
    reset();
    ORDERS = SAMPLE;
    pageConfig = { allowedDomains: DOMAINS, jobs: {} };
    assert.match((await job.peek()).error, /^Add jobs\.oldPending to config\/autoJobs\.json first/);
    pageConfig = { allowedDomains: DOMAINS, jobs: { oldPending: { ...JOB_CFG, groups: [] } } };
    assert.match((await job.peek()).error, /groups must list at least one/);
    pageConfig = new Error('config/autoJobs.json is not valid JSON');
    assert.strictEqual((await job.peek()).error, 'config/autoJobs.json is not valid JSON');
    pageConfig = PAGE_CFG;
    readError = new Error('Connection lost (a detail for the log only)');
    const warn = console.warn;
    console.warn = () => {};
    try {
      const p = await job.peek();
      assert.deepStrictEqual([p.error, p.sales, p.mails], ['Could not read the orders from the database', [], []]);
    } finally {
      console.warn = warn;
    }
    assert.strictEqual(calls.send.length, 0);
  });
  await check('preview: the mail of the first group (config order) that has orders, as it would be sent; refused when no group has any', async () => {
    reset();
    ORDERS = SAMPLE;
    pageConfig = { allowedDomains: DOMAINS, jobs: { oldPending: withGroups(GROUP_C, GROUP_B, GROUP_A) } };
    const v = await job.preview();
    assert.strictEqual(v.subject, subject('SalesB', formatDayLong(calls.read[0].dateThai)), 'SalesC has no orders, so SalesB is shown');
    assert.deepStrictEqual([v.orderCount, v.chartCount], [2, 0]);
    assert(v.html.startsWith('<!DOCTYPE html>') && v.html.includes('Team: SalesB-Assistant1') && v.html.includes('>C002</td>'));
    assert(v.html.includes('>3-5 Months</td>'), 'the Preview button uses the age of the config too');
    ORDERS = [order('BBC2608004', 'Someone-Else')];
    await assert.rejects(job.preview(), /no mail to show/);
    pageConfig = { allowedDomains: DOMAINS, jobs: {} };
    await assert.rejects(job.preview(), /Add jobs\.oldPending/);
    assert.strictEqual(calls.send.length, 0);
  });

  await check('the real data/old-pending-sent.json is unchanged (every run here used a temporary file)', () => {
    assert.strictEqual(stamp(REAL_SENT), realSentBefore);
  });
  fs.rmSync(TMP, { recursive: true, force: true });

  if (process.argv.includes('--db')) {
    const day = (process.argv.find((a) => a.startsWith('--day=')) || '').slice(6) || todayThai();
    let settings;
    try {
      const block = realLoadConfig().jobs.oldPending;
      if (!block) throw new Error('config/autoJobs.json has no jobs.oldPending block');
      settings = readSettings(block);
    } catch (err) {
      console.log(`\nconfig: ${err.message}; using the defaults (BBC/BBQ, older than 6 months) and no group`);
      settings = { prefixes: ['BBC', 'BBQ'], minMonths: 6, maxMonths: null, groups: [] };
    }
    console.log(`\n--db: old pending orders for a send on ${day} (SELECT on OrdHD / OrdDT only; no customer, no address)`);
    const found = await realReadOrders({ dateThai: day, prefixes: settings.prefixes, minMonths: settings.minMonths, maxMonths: settings.maxMonths });
    console.log(`order dates ${found.from || '(no limit)'} to ${found.to}: ${found.orders.length} order(s)`);
    const { byGroup, unmatched } = assignToGroups(found.orders, settings.groups);
    for (const g of settings.groups) {
      const perName = new Map();
      for (const o of byGroup.get(g.name)) {
        const p = perName.get(o.sales) || { orders: 0, amount: 0 };
        perName.set(o.sales, { orders: p.orders + 1, amount: p.amount + o.amount });
      }
      const names = [...perName].map(([n, p]) => `${n} ${p.orders}, USD ${p.amount.toFixed(2)}`).join('; ');
      console.log(`group ${g.name}: ${byGroup.get(g.name).length} order(s)${names ? ` (${names})` : ''}`);
    }
    for (const u of unmatched) console.log(`no group: ${u.sales} ${u.orders} order(s)`);
    process.exit(process.exitCode || 0);
  }
  console.log(`\n${passed} checks passed`);
}

main().catch((err) => { console.error(err); process.exit(1); });
