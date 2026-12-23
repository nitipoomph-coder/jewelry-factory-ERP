/**
 * Checks of the Sales Target job (no mail is sent, nothing is written to the database).
 *
 *   node scripts/test-sales-target.js         logic checks only (the mail server and the database are replaced by stubs)
 *   node scripts/test-sales-target.js --db    also reads the real month-to-date from the view (SELECT only) and prints it
 *                                               --day=YYYY-MM-DD  (default: today, Thai time)
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Replace the mail server and the database reader BEFORE the job is loaded (the job takes them at load time)
const mail = require('../services/mailService');
const salesService = require('../services/salesTargetService');
const realReadMonthSales = salesService.readMonthSales;
const calls = { send: [], read: [] };
let readResult = { achieved: 1223513.08, orders: 700, from: '2026-12-01', to: '2026-12-18' };
let acceptAll = true;
mail.sendMail = async (m) => {
  calls.send.push(m);
  const all = [...m.to, ...m.cc, ...m.bcc];
  return acceptAll ? { accepted: all, rejected: [] } : { accepted: [], rejected: all };
};
salesService.readMonthSales = async (args) => {
  calls.read.push(args.dateThai);
  return { ...readResult, from: `${args.dateThai.slice(0, 7)}-01`, to: args.dateThai };
};

const { evaluate, readTarget, monthStart } = salesService;
const job = require('../jobs/salesTargetJob');
const { isFriday, formatDay, formatPeriod, buildEmail } = job;
const { createScheduler } = require('../jobs/scheduler');
const { buildStatus } = require('../jobs/statusView');
const { jobSlots } = require('../jobs/jobConfig');

let passed = 0;
function check(name, fn) {
  return Promise.resolve().then(fn).then(() => { passed += 1; console.log(`ok   ${name}`); }, (err) => { console.error(`FAIL ${name}: ${err.message}`); process.exitCode = 1; });
}
const reset = () => { calls.send.length = 0; calls.read.length = 0; acceptAll = true; };

// Fake addresses on the company domain, only for these checks
const JOB_CFG = {
  enabled: true, time: '18:00', fromName: 'CLL Sales Target', retryEveryMinutes: 5, giveUpAfterMinutes: 120,
  to: ['a@clljewelry.com'], cc: ['b@clljewelry.com'], bcc: ['c@clljewelry.com'],
  targets: { '2026-12': 1500000, '2026-11': 0, '2026-10': '900000' },
};
const DOMAINS = ['@clljewelry.com'];
const base = { jobConfig: JOB_CFG, allowedDomains: DOMAINS };
const FRIDAY = '2026-12-18';
const SATURDAY = '2026-12-19';

async function main() {
  await check('Friday is computed from the Thai date alone', () => {
    assert.strictEqual(isFriday('2026-12-18'), true);
    for (const d of ['2026-12-14', '2026-12-17', '2026-12-19', '2026-12-20']) assert.strictEqual(isFriday(d), false, d);
    assert.strictEqual(isFriday('2027-01-01'), true); // Friday across a year change
  });

  await check('target: a positive number for the month, otherwise a clear message', () => {
    assert.deepStrictEqual(readTarget(JOB_CFG, FRIDAY), { ok: true, month: '2026-12', target: 1500000 });
    const missing = readTarget(JOB_CFG, '2027-01-08');
    assert(!missing.ok && missing.message.includes('2027-01') && missing.message.includes('jobs.salesTarget.targets'));
    assert(!readTarget(JOB_CFG, '2026-11-06').ok, 'zero is not a target');
    assert(!readTarget(JOB_CFG, '2026-10-02').ok, 'a text is not a number');
    assert(!readTarget({}, FRIDAY).ok && !readTarget(undefined, FRIDAY).ok && !readTarget({ targets: [] }, FRIDAY).ok, 'no block or no targets');
    assert(!readTarget({ targets: { '2026-12': -5 } }, FRIDAY).ok && !readTarget({ targets: { '2026-12': null } }, FRIDAY).ok);
  });

  await check('figures: remaining is Target minus Achieved, whole percent', () => {
    assert.deepStrictEqual(evaluate(1500000, 1223513.08), { target: 1500000, achieved: 1223513.08, remaining: 276486.92, percent: 82 });
    assert.deepStrictEqual(evaluate(1500000, 0), { target: 1500000, achieved: 0, remaining: 1500000, percent: 0 });
  });
  await check('figures: above target shows 0.00 to achieve and the real percent', () => {
    assert.deepStrictEqual(evaluate(1500000, 1680000), { target: 1500000, achieved: 1680000, remaining: 0, percent: 112 });
    assert.deepStrictEqual(evaluate(1500000, 1500000), { target: 1500000, achieved: 1500000, remaining: 0, percent: 100 });
  });
  await check('figures: money rounds to cents (float sums), percent rounds to the nearest whole number', () => {
    assert.strictEqual(evaluate(1000, 0.1 + 0.2).achieved, 0.3);
    assert.strictEqual(evaluate(1500000.1 + 0.2, 100).target, 1500000.3);
    assert.strictEqual(evaluate(1000, 996).percent, 100, '99.6 % rounds up to 100 while 4.00 is still to achieve (owner may prefer rounding down)');
    assert.strictEqual(evaluate(1000, 996).remaining, 4);
    assert.strictEqual(evaluate(1000, 994).percent, 99);
  });

  await check('month start and dates are Gregorian', () => {
    assert.strictEqual(monthStart('2026-12-18'), '2026-12-01');
    assert.strictEqual(formatDay('2026-12-18'), '18 December 2026');
    assert.strictEqual(formatPeriod('2026-12-18'), '01 – 18 December 2026');
    assert.strictEqual(formatPeriod('2026-12-01'), '01 December 2026');
  });

  const figures = evaluate(1500000, 1223513.08);
  await check('mail: subject pattern, heading, four cells, signs after the numbers', () => {
    const m = buildEmail({ dateThai: FRIDAY, figures });
    assert.strictEqual(m.subject, 'SSA_Sales Amount Weekly 18 December 2026 $1,223,513.08');
    assert(!m.subject.includes('[TEST]'), 'no [TEST] mark (a test mail looks like the real one)');
    assert(m.html.includes('Sales Amount Weekly 01 – 18 December 2026'), 'heading shows the period');
    for (const label of ['Target', 'Achieved', 'Amount to achieve Target', '% to Target']) assert(m.html.includes(`>${label}</div>`), label);
    for (const value of ['1,500,000.00', '1,223,513.08', '276,486.92']) assert(m.html.includes(`><span style="font-size:16px;">$</span> ${value}</div>`), `$ before ${value}`);
    assert(m.html.includes('>82 <span style="font-size:16px;">%</span>'), '% stays after the number');
    assert.strictEqual(m.html.split('width="25%"').length - 1, 4, 'four equal cells');
    assert(!/width="\d+"/.test(m.html) && !/table-layout:fixed/.test(m.html), 'full width card, no fixed pixel widths (a longer number makes room by itself)');
    assert(m.text.includes('Target : $ 1,500,000.00') && m.text.includes('Achieved : $ 1,223,513.08') && m.text.includes('Amount to achieve Target : $ 276,486.92') && m.text.includes('% to Target : 82 %'));
    assert(!/2569|dear|hello|greeting/i.test(m.html + m.text), 'Gregorian years, no greeting');
  });
  await check('mail: Outlook-safe (tables and inline styles only) and no customer or order names', () => {
    const m = buildEmail({ dateThai: FRIDAY, figures });
    assert(!/<script|<style|<img|<link|class=/i.test(m.html));
    assert(m.html.includes('<table') && m.html.includes('style="'));
    assert(!/Cust|Order No|BBC|BBQ/i.test(m.html + m.text));
  });
  await check('mail: above target shows $ 0.00 and the real percent', () => {
    const m = buildEmail({ dateThai: FRIDAY, figures: evaluate(1500000, 1680000) });
    assert(m.html.includes('><span style="font-size:16px;">$</span> 0.00</div>') && m.html.includes('>112 <span style="font-size:16px;">%</span>'));
  });

  await check('run: scheduled Friday with a target sends one mail', async () => {
    reset();
    const steps = [];
    const r = await job.run({ ...base, dateThai: FRIDAY, report: (k, s) => steps.push(`${k}:${s}`) });
    assert.strictEqual(r.status, 'ok');
    assert.strictEqual(calls.send.length, 1);
    assert.deepStrictEqual(calls.read, [FRIDAY]);
    assert.strictEqual(calls.send[0].subject, 'SSA_Sales Amount Weekly 18 December 2026 $1,223,513.08');
    assert.strictEqual(calls.send[0].fromName, 'CLL Sales Target');
    assert.deepStrictEqual(calls.send[0].to, ['a@clljewelry.com']);
    assert.deepStrictEqual(steps, ['read:active', 'read:done', 'send:active', 'send:done', 'accepted:done']);
    assert.deepStrictEqual(r.recipientResults.map((x) => x.result), ['accepted', 'accepted', 'accepted']);
    assert.deepStrictEqual(r.data.sales, { month: '2026-12', target: 1500000, achieved: 1223513.08, remaining: 276486.92, percent: 82, from: '2026-12-01', to: '2026-12-18' });
    assert(r.message.includes('Achieved $1,223,513.08 of $1,500,000.00 (82 %)'));
    assert(!/\d \$(?!\d)/.test(calls.send[0].subject + r.message), 'the $ never stands after a number (old form "1,223,513.08 $")');
  });
  await check('run: scheduled run on a day that is not a Friday is skipped, nothing read, nothing sent', async () => {
    reset();
    const r = await job.run({ ...base, dateThai: SATURDAY });
    assert.strictEqual(r.status, 'skipped');
    assert(r.message.includes('Not a Friday'));
    assert.strictEqual(calls.send.length + calls.read.length, 0);
    // A bad recipient list must not make the other six days fail
    const bad = await job.run({ jobConfig: { ...JOB_CFG, to: ['x@gmail.com'] }, allowedDomains: DOMAINS, dateThai: SATURDAY });
    assert.strictEqual(bad.status, 'skipped');
    await assert.rejects(job.run({ jobConfig: { ...JOB_CFG, to: ['x@gmail.com'] }, allowedDomains: DOMAINS, dateThai: FRIDAY }), /outside the allowed domains/);
  });
  await check('run: a month without a valid target is skipped with a clear message, no mail', async () => {
    reset();
    const r = await job.run({ ...base, dateThai: '2027-01-08' }); // a Friday, no target for 2027-01
    assert.strictEqual(r.status, 'skipped');
    assert(r.message.includes('No sales target for 2027-01') && r.message.endsWith('no mail'));
    const zero = await job.run({ ...base, dateThai: '2026-11-06' });
    assert(zero.status === 'skipped' && zero.message.includes('not a positive number'));
    assert.strictEqual(calls.send.length + calls.read.length, 0);
  });
  await check('run: manual send (mode mail) works on any day and uses that day month-to-date', async () => {
    reset();
    const r = await job.run({ ...base, dateThai: SATURDAY, mode: 'mail' });
    assert.strictEqual(r.status, 'ok');
    assert.strictEqual(calls.send.length, 1);
    assert(calls.send[0].subject.includes('19 December 2026'));
    assert.deepStrictEqual(calls.read, [SATURDAY]);
  });
  await check('run: test mail (test: true) goes only to the test address, same subject, on any day; dry run and save send nothing', async () => {
    reset();
    await assert.rejects(job.run({ ...base, dateThai: SATURDAY, test: true }), /test address/, 'no test address: refused');
    assert.strictEqual(calls.send.length, 0);
    const t = await job.run({ ...base, dateThai: SATURDAY, test: true, overrides: { to: 'tester@clljewelry.com', cc: 'b@clljewelry.com' } });
    assert(t.status === 'ok' && calls.send.length === 1);
    assert.strictEqual(calls.send[0].subject, 'SSA_Sales Amount Weekly 19 December 2026 $1,223,513.08');
    assert.deepStrictEqual([calls.send[0].to, calls.send[0].cc, calls.send[0].bcc], [['tester@clljewelry.com'], [], []], 'never the real to / cc / bcc');
    reset();
    const d = await job.run({ ...base, dateThai: FRIDAY, dryRun: true });
    assert(d.status === 'dry-run' && d.email.subject.includes('$1,223,513.08') && d.message.includes('Achieved $1,223,513.08 of $1,500,000.00 (not sent)'));
    const s = await job.run({ ...base, dateThai: FRIDAY, mode: 'save' });
    assert(s.status === 'skipped' && s.message.includes('no database save'));
    assert.strictEqual(calls.send.length, 0);
  });
  await check('run: the mail server rejecting every address is a failure (the scheduler retries)', async () => {
    reset();
    acceptAll = false;
    await assert.rejects(job.run({ ...base, dateThai: FRIDAY }), /rejected every address/);
    reset();
  });

  // The real scheduler with a fake clock and the stubbed mail/database: Friday 18:00 sends once, Saturday is skipped once
  const statePath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'salestarget-')), 'state.json');
  let nowMs = Date.parse('2026-12-18T10:59:00Z'); // Friday 17:59 Thai
  const cfg = { allowedDomains: DOMAINS, jobs: { salesTarget: JOB_CFG } };
  const silent = { log() {}, error() {} };
  const scheduler = createScheduler({ jobs: { salesTarget: job }, readConfig: () => cfg, statePath, clock: () => new Date(nowMs), log: silent, isEnabled: () => true });
  const at = (iso) => { nowMs = Date.parse(iso); };
  await check('scheduler: nothing before 18:00, one mail at 18:00 on Friday, none again that day', async () => {
    reset();
    await scheduler.tick();
    assert.strictEqual(calls.send.length, 0);
    at('2026-12-18T11:00:30Z'); await scheduler.tick(); await scheduler.tick();
    assert.strictEqual(calls.send.length, 1);
    assert.strictEqual(scheduler.getState().jobs.salesTarget.status, 'ok');
    assert.deepStrictEqual(jobSlots('salesTarget', JOB_CFG).map((x) => x.key), ['salesTarget']);
  });
  await check('scheduler: Saturday 18:00 does not wake the job: no mail, no state change, no history row', async () => {
    reset();
    const before = JSON.stringify(scheduler.getState());
    at('2026-12-19T11:00:30Z'); await scheduler.tick(); await scheduler.tick();
    assert.strictEqual(calls.send.length, 0);
    assert.strictEqual(calls.read.length, 0, 'the database is not even read');
    assert.strictEqual(JSON.stringify(scheduler.getState()), before);
    assert.strictEqual(scheduler.getState().jobs.salesTarget.date, '2026-12-18', 'still last Friday');
  });
  await check('scheduler: a failed send retries after 5 minutes (next Friday) and then sends once', async () => {
    reset();
    acceptAll = false;
    at('2026-12-25T11:00:30Z'); await scheduler.tick(); // 25 Dec 2026 is a Friday (a holiday still sends)
    assert.strictEqual(scheduler.getState().jobs.salesTarget.status, 'retrying');
    acceptAll = true;
    at('2026-12-25T11:03:00Z'); await scheduler.tick();
    assert.strictEqual(calls.send.length, 1, 'only the failed attempt so far, no retry before 5 minutes');
    at('2026-12-25T11:06:00Z'); await scheduler.tick();
    assert.strictEqual(scheduler.getState().jobs.salesTarget.status, 'ok');
    assert.strictEqual(scheduler.getState().jobs.salesTarget.attempts, 2);
    assert.strictEqual(calls.send.length, 2);
  });
  await check('status view: the figures of the run reach the page, a month without a target shows its message', () => {
    const state = scheduler.getState();
    const status = buildStatus({ config: cfg, configError: null, state, jobs: { salesTarget: job }, schedulerEnabled: true, nowMs: Date.parse('2026-12-25T12:00:00Z') });
    const view = status.jobs[0];
    assert.deepStrictEqual(view.times, ['18:00']);
    assert.strictEqual(view.status, 'ok');
    assert.strictEqual(view.rounds[0].sales.percent, 82);
    assert.strictEqual(view.rounds[0].summary, null);
    const none = buildStatus({ config: cfg, configError: null, state: { jobs: {}, history: [] }, jobs: { salesTarget: job }, schedulerEnabled: true, nowMs: Date.parse('2026-12-25T08:00:00Z') });
    assert.strictEqual(none.jobs[0].rounds[0].sales, null);
  });
  await check('status view: a day that is not a Friday shows "Not today" and the next Friday, never "Waiting"', () => {
    const empty = { jobs: {}, history: [] };
    const view = (iso, extra = {}) => buildStatus({ config: cfg, configError: null, state: empty, jobs: { salesTarget: job }, schedulerEnabled: true, nowMs: Date.parse(iso), ...extra }).jobs[0];
    // Monday 12:00 Thai, Monday 19:00 Thai (after the run time), Saturday 12:00 Thai, Thursday 23:30 Thai
    for (const iso of ['2026-12-21T05:00:00Z', '2026-12-21T12:00:00Z', '2026-12-19T05:00:00Z', '2026-12-24T16:30:00Z']) {
      const v = view(iso);
      assert.strictEqual(v.status, 'idle', iso);
      assert.strictEqual(v.message, 'Runs on Fridays only');
      assert.strictEqual(v.nextAt, '2026-12-25T11:00:00.000Z', `${iso}: next run is Friday 18:00 Thai`);
      assert(v.steps.every((s) => s.state === 'pending'), 'nothing active, nothing skipped');
    }
    assert.strictEqual(view('2026-12-24T17:30:00Z').status, 'waiting', 'Friday 00:30 Thai is a Friday: waiting for 18:00');
    assert.strictEqual(view('2026-12-25T05:00:00Z').status, 'waiting');
    assert.strictEqual(view('2026-12-25T05:00:00Z').nextAt, '2026-12-25T11:00:00.000Z');
    assert.strictEqual(view('2026-12-21T05:00:00Z', { schedulerEnabled: false }).nextAt, null, 'scheduler off: no next run to promise');
    const off = buildStatus({ config: { ...cfg, jobs: { salesTarget: { ...JOB_CFG, enabled: false } } }, configError: null, state: empty, jobs: { salesTarget: job }, schedulerEnabled: true, nowMs: Date.parse('2026-12-21T05:00:00Z') });
    assert.strictEqual(off.jobs[0].status, 'disabled', 'turned off beats not today');
  });

  if (process.argv.includes('--db')) {
    const day = (process.argv.find((a) => a.startsWith('--day=')) || '').slice(6) || new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
    console.log(`\n--db: reading the real month-to-date up to ${day} (SELECT on dbo.VW_Web_SalesAllOrdersHD only)`);
    const sales = await realReadMonthSales({ dateThai: day });
    console.log(sales);
    console.log('owner check: legacy report 1-22 Dec 2026 = 2,067,218.51 USD (checked on 2026-12-22; orders keyed late can move the total of a past date)');
    process.exit(process.exitCode || 0);
  }
  console.log(`\n${passed} checks passed`);
}

main().catch((err) => { console.error(err); process.exit(1); });
