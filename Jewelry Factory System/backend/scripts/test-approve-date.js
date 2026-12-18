/**
 * Checks of the Approve Date job and the two-round scheduler (no mail is sent, nothing is written to the database).
 *
 *   node scripts/test-approve-date.js            logic checks only (no database, no network)
 *   node scripts/test-approve-date.js --db       also reads the real orders (SELECT only) and prints a dry run
 *                                                  --day=YYYY-MM-DD  --time=HH:MM   (default: now) to look at an older window
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { roundWindow, openWindow, roundName, previousWorkingDay } = require('../jobs/approveWindow');
const { jobSlots } = require('../jobs/jobConfig');
const { summarize } = require('../services/approveOrdersService');
const { buildEmail, clock12 } = require('../jobs/approveDateJob');
const { senderWithName } = require('../services/mailService');
const { createScheduler } = require('../jobs/scheduler');
const { buildStatus } = require('../jobs/statusView');

let passed = 0;
function check(name, fn) {
  return Promise.resolve().then(fn).then(() => { passed += 1; console.log(`ok   ${name}`); }, (err) => { console.error(`FAIL ${name}: ${err.message}`); process.exitCode = 1; });
}

const ORDERS = [
  { orderNo: 'BBC2619536', customer: 'A003', currency: 'USD', qty: 100, amountOrder: 7920, amountUsd: 7920, silverG: 811.9, createdAt: '' },
  { orderNo: 'BBQ2600001', customer: 'N080', currency: 'EUR', qty: 50, amountOrder: 1000, amountUsd: 1100.5, silverG: 20.05, createdAt: '' },
  { orderNo: 'BBT2600002', customer: 'Q037', currency: 'USD', qty: 7, amountOrder: 364, amountUsd: 364, silverG: 5, createdAt: '' },
  { orderNo: 'BBP2600668', customer: 'N044', currency: 'USD', qty: 210, amountOrder: 0, amountUsd: 0, silverG: 0, createdAt: '' },
];

async function main() {
  await check('round windows chain without gaps', () => {
    const times = ['12:00', '18:00'];
    assert.deepStrictEqual(roundWindow('2026-12-10', times, 0), { from: '2026-12-09 18:00:00', to: '2026-12-10 12:00:00' });
    assert.deepStrictEqual(roundWindow('2026-12-10', times, 1), { from: '2026-12-10 12:00:00', to: '2026-12-10 18:00:00' });
  });
  await check('Monday starts at Saturday (Sunday has no approvals)', () => {
    assert.strictEqual(previousWorkingDay('2026-12-14'), '2026-12-12'); // 14 Dec 2026 is a Monday
    assert.strictEqual(roundWindow('2026-12-14', ['12:00', '18:00'], 0).from, '2026-12-12 18:00:00');
  });
  await check('open window runs from the last round time to now', () => {
    assert.deepStrictEqual(openWindow('2026-12-10', 13 * 60 + 5, ['12:00', '18:00'], 9), { from: '2026-12-10 12:00:00', to: '2026-12-10 13:05:09' });
    assert.strictEqual(openWindow('2026-12-10', 9 * 60, ['12:00', '18:00']).from, '2026-12-09 18:00:00');
  });
  await check('round names', () => {
    assert.strictEqual(roundName('12:00'), 'รอบเช้า');
    assert.strictEqual(roundName('18:00'), 'รอบเย็น');
  });
  await check('slots: time keeps the job id, times adds a key per round', () => {
    assert.deepStrictEqual(jobSlots('silverRate', { time: '08:00' }).map((s) => s.key), ['silverRate']);
    assert.deepStrictEqual(jobSlots('approveDate', { times: ['18:00', '12:00'] }).map((s) => s.key), ['approveDate#1200', 'approveDate#1800']);
    assert.throws(() => jobSlots('x', { times: ['12:00', '12:00'] }));
    assert.throws(() => jobSlots('x', { times: ['25:00'] }));
  });
  await check('summary: Total Order counts all, qty and amounts leave out BBT, USD and EUR are separate (no conversion)', () => {
    const s = summarize(ORDERS);
    assert.deepStrictEqual({ o: s.orders, q: s.qty, u: s.usd, e: s.eur, eo: s.eurOrders, g: s.silverG, l: s.leftOutOfTotals }, { o: 4, q: 150, u: 7920, e: 1000, eo: 1, g: 831.95, l: 1 });
  });
  await check('summary: BBP pieces are left out of Total Quantity only (legacy mail 16 Dec 2026: 41 orders, 3,660 pcs)', () => {
    const s = summarize(ORDERS);
    assert.strictEqual(s.orders, 4);
    assert.strictEqual(s.leftOutOfQty, 1);
    assert.strictEqual(summarize(ORDERS, ['BBT'], []).qty, 360, 'without the BBP rule the 210 pieces count');
  });
  await check('mail: subject, heading, summary, table, customer codes only', () => {
    const mail = buildEmail({ dateThai: '2026-12-10', roundLabel: 'รอบเย็น', orders: ORDERS, summary: summarize(ORDERS) });
    assert.strictEqual(mail.subject, 'FW: SSA_PO_01_Order Approve Daily 10 December 2026');
    assert(mail.html.includes('ออเดอร์ Approve Date 10 December 2026 (รอบเย็น)'));
    assert(mail.html.includes('Total Order') && mail.html.includes('BBC2619536') && mail.html.includes('7,920.00'));
    assert(mail.html.includes('A003') && mail.html.includes('Total Quantity') && mail.html.includes('BBT2600002'), 'customer bands, excluded order listed');
    assert(!mail.html.includes('†') && !mail.html.includes('BBT2600002 *') && mail.text.includes('Left out of quantity only (prefix BBP)'), 'no marks after order numbers, BBP explained in the note');
    assert(mail.text.includes('A003  Total Order 1 Order, Total Quantity 100 PCS, Total Amount 7,920.00 $, Total Silver Weight 811.90 g'), 'customer line: units after the numbers, silver weight per customer');
    assert(mail.text.includes('BBT2600002 / 364.00 $') && mail.text.includes('BBQ2600001 / 1,000.00 €') && !mail.text.includes('1,100.50'), 'every order amount in its own currency, never converted, sign after the number');
    const two = buildEmail({ dateThai: '2026-12-10', roundLabel: 'รอบเย็น', orders: [ORDERS[0], { ...ORDERS[0], orderNo: 'BBC2619537' }], summary: summarize(ORDERS.slice(0, 1)) });
    assert.strictEqual(two.html.split('border-right:1px solid #e6ebf2;').length - 1, 2, 'a line after each of the two filled order cells (also the last one), empty cells stay blank');
    assert(mail.html.includes('Total Silver Weight') && mail.html.includes('831.95') && mail.text.includes('Total Silver Weight : 831.95 g'));
    assert(!/<script|<style|<img/i.test(mail.html), 'table layout and inline styles only');
    const timed = buildEmail({ dateThai: '2026-12-10', roundLabel: 'รอบเย็น', roundTime: '18:00', orders: ORDERS, summary: summarize(ORDERS) });
    assert(timed.html.includes('(รอบเย็น 06:00 PM)'), 'round time in the heading, 12-hour clock');
    assert.strictEqual(clock12('12:00'), '12:00 PM', 'noon is PM');
    assert.strictEqual(clock12('00:30'), '12:30 AM');
    assert.strictEqual(clock12('13:10'), '01:10 PM');
    assert(buildEmail({ dateThai: '2026-12-10', roundLabel: 'x', orders: [], summary: summarize([]) }, { test: true }).subject.startsWith('[TEST] '));
  });

  await check('mail: EUR amount is separate from the dollars, customer line shows it only with a EUR order', () => {
    const mail = buildEmail({ dateThai: '2026-12-10', roundLabel: 'รอบเย็น', orders: ORDERS, summary: summarize(ORDERS) });
    assert(mail.text.includes('Total Amount : 1,000.00 €') && mail.text.includes('Total Amount : 7,920.00 $'), 'strip has both cells');
    assert(mail.html.includes('width="20%"'), 'five cells in the strip');
    assert(mail.text.includes('N080  Total Order 1 Order, Total Quantity 50 PCS, Total Amount 1,000.00 €, Total Silver Weight 20.05 g'), 'EUR-only customer: only the EUR amount, no 0.00 $');
    const mixed = [...ORDERS, { orderNo: 'BBC2600009', customer: 'N080', currency: 'USD', qty: 5, amountOrder: 200, amountUsd: 200, silverG: 1, createdAt: '' }];
    const m = buildEmail({ dateThai: '2026-12-10', roundLabel: 'x', orders: mixed, summary: summarize(mixed) });
    assert(m.text.includes('N080  Total Order 2 Order, Total Quantity 55 PCS, Total Amount 200.00 $, Total Amount 1,000.00 €, Total Silver Weight 21.05 g'), 'mixed customer: $ then €');
    const none = buildEmail({ dateThai: '2026-12-10', roundLabel: 'x', orders: [ORDERS[0]], summary: summarize([ORDERS[0]]) });
    assert(none.text.includes('Total Amount : 0.00 €') && none.html.includes('width="20%"'), 'no EUR order: the strip still has the EUR cell, 0.00');
    assert(!none.text.includes('N080') && none.text.split('€').length - 1 === 1, 'no EUR order: customer lines carry no €');
  });

  await check('sender name: a job can show its own name, the address stays MAIL_FROM', () => {
    const from = 'CLL Silver Rate <hello@clljewelry.com>';
    assert.strictEqual(senderWithName(from), from, 'no name set keeps MAIL_FROM');
    assert.strictEqual(senderWithName(from, '   '), from, 'blank name keeps MAIL_FROM');
    assert.deepStrictEqual(senderWithName(from, 'CLL Approve Date'), { name: 'CLL Approve Date', address: 'hello@clljewelry.com' });
    assert.deepStrictEqual(senderWithName('hello@clljewelry.com', 'CLL Approve Date'), { name: 'CLL Approve Date', address: 'hello@clljewelry.com' });
    assert.strictEqual(senderWithName(from, 'Bad\r\nBcc: x@y.com <a>"').name, 'Bad Bcc: x@y.com a', 'line breaks, quotes and brackets are removed');
  });

  // Scheduler with two rounds, a fake clock and a fake job (temporary state file)
  const statePath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'autojobs-')), 'state.json');
  let nowMs = Date.parse('2026-12-10T04:59:00Z'); // 11:59 Thai
  const calls = [];
  let failNext = false;
  const fakeJob = {
    id: 'approveDate', label: 'Approve Date Mail', steps: [{ key: 'read', label: 'Read' }, { key: 'send', label: 'Send' }],
    run: async ({ round, report }) => {
      report('read', 'active'); report('read', 'done'); report('send', 'active');
      if (failNext) { failNext = false; throw new Error('SMTP down'); }
      report('send', 'done');
      calls.push(round.time);
      return { status: 'ok', message: `sent ${round.time}`, data: { summary: { orders: 1 } }, recipientResults: [] };
    },
  };
  const cfg = { allowedDomains: ['@clljewelry.com'], jobs: { approveDate: { enabled: true, times: ['12:00', '18:00'], to: ['a@clljewelry.com'], retryEveryMinutes: 5, giveUpAfterMinutes: 120 } } };
  const silent = { log() {}, error() {} };
  const scheduler = createScheduler({ jobs: { approveDate: fakeJob }, readConfig: () => cfg, statePath, clock: () => new Date(nowMs), log: silent, isEnabled: () => true });
  const at = (iso) => { nowMs = Date.parse(iso); };

  await check('scheduler: nothing before 12:00, morning round at 12:00, evening round at 18:00, each once', async () => {
    await scheduler.tick();
    assert.deepStrictEqual(calls, []);
    at('2026-12-10T05:00:30Z'); await scheduler.tick(); await scheduler.tick();
    assert.deepStrictEqual(calls, ['12:00']);
    at('2026-12-10T11:00:30Z'); await scheduler.tick(); await scheduler.tick();
    assert.deepStrictEqual(calls, ['12:00', '18:00']);
    const keys = Object.keys(scheduler.getState().jobs).sort();
    assert.deepStrictEqual(keys, ['approveDate#1200', 'approveDate#1800']);
    assert.deepStrictEqual(scheduler.getState().history.map((h) => h.round), ['12:00', '18:00']);
  });
  await check('scheduler: a failed round retries after 5 minutes and the other round is not affected', async () => {
    at('2026-12-11T05:00:30Z'); failNext = true; // next day, morning round fails
    await scheduler.tick();
    assert.strictEqual(scheduler.getState().jobs['approveDate#1200'].status, 'retrying');
    at('2026-12-11T05:03:00Z'); await scheduler.tick();
    assert.strictEqual(calls.length, 2, 'no retry before 5 minutes');
    at('2026-12-11T05:06:00Z'); await scheduler.tick();
    assert.strictEqual(scheduler.getState().jobs['approveDate#1200'].status, 'ok');
    assert.strictEqual(scheduler.getState().jobs['approveDate#1200'].attempts, 2);
  });
  await check('scheduler: a round missed by more than giveUpAfterMinutes is marked missed, not sent late', async () => {
    at('2026-12-12T09:30:00Z'); // Saturday 16:30 Thai: morning round is 4.5 h late, evening round still open
    await scheduler.tick();
    assert.strictEqual(scheduler.getState().jobs['approveDate#1200'].status, 'gave_up');
    assert.strictEqual(calls.length, 3, 'the late morning round was not sent');
    assert.strictEqual(scheduler.getState().jobs['approveDate#1800'].date, '2026-12-10', 'evening round of 12 Dec has not started');
  });
  await check('status view: two rounds, focus on the one that is waiting', () => {
    const state = { history: [], jobs: { 'approveDate#1200': { date: '2026-12-10', status: 'ok', attempts: 1, message: 'sent', data: { summary: { orders: 1 } }, steps: {}, recipients: [] } } };
    const status = buildStatus({ config: cfg, configError: null, state, jobs: { approveDate: fakeJob }, schedulerEnabled: true, nowMs: Date.parse('2026-12-10T08:00:00Z') }); // 15:00 Thai
    const view = status.jobs[0];
    assert.deepStrictEqual(view.times, ['12:00', '18:00']);
    assert.deepStrictEqual(view.rounds.map((r) => r.status), ['ok', 'waiting']);
    assert.strictEqual(view.status, 'waiting');
    assert.strictEqual(view.rounds[0].summary.orders, 1);
  });

  if (process.argv.includes('--db')) {
    const { readApprovedOrders } = require('../services/approveOrdersService');
    const approve = require('../jobs/approveDateJob');
    const day = (process.argv.find((a) => a.startsWith('--day=')) || '').slice(6);
    const time = (process.argv.find((a) => a.startsWith('--time=')) || '').slice(7);
    const window = day && time ? { from: `${day} 00:00:00`, to: `${day} ${time}:00` } : null;
    console.log('\n--db: reading real orders (SELECT only)');
    if (window) {
      const orders = await readApprovedOrders(window);
      console.log(window, summarize(orders));
    } else {
      const peek = await approve.peek();
      console.log(peek.window, peek.summary, `${peek.orders.length} order(s)`, peek.error || '');
    }
    process.exit(process.exitCode || 0);
  }
  console.log(`\n${passed} checks passed`);
}

main().catch((err) => { console.error(err); process.exit(1); });
