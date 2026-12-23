/**
 * Checks of the Run now buttons working together with the scheduler (jobs/scheduler.js runManual + jobs/silverRateJob.js manualRunEndsRound).
 * Fake jobs only: no database, no mail, no Kitco. The state file is a temp file. Nothing real is pressed.
 *
 *   node scripts/test-manual-run.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createScheduler, readState } = require('../jobs/scheduler');
const { buildStatus } = require('../jobs/statusView');
const { manualRunEndsRound } = require('../jobs/silverRateJob');

let passed = 0;
function check(name, fn) {
  return Promise.resolve().then(fn).then(() => { passed += 1; console.log(`ok   ${name}`); }, (err) => { console.error(`FAIL ${name}: ${err.message}`); process.exitCode = 1; });
}

const STEPS = [
  { key: 'price', label: 'Read Kitco price' },
  { key: 'save', label: 'Save rate to database' },
  { key: 'send', label: 'Send mail' },
  { key: 'accepted', label: 'Mail server accepted' },
];
const ADDRESSES = ['a@clljewelry.com', 'b@clljewelry.com'];
const ACCEPTED = ADDRESSES.map((address) => ({ address, field: 'to', result: 'accepted' }));
const CFG = { allowedDomains: ['@clljewelry.com'], jobs: { silverRate: { enabled: true, time: '08:00', to: ADDRESSES, retryEveryMinutes: 1, giveUpAfterMinutes: 120 } } };
const SILENT = { log() {}, error() {} };

/**
 * A fake silver job. It reports its steps the way the real one does.
 *   scheduleFails: how many scheduled runs throw first (Kitco has no 08:00 price yet)
 *   manual: what a press does { status, saveOk, priceDate, throws }
 *   hold: a promise every run waits for (keeps a run open)
 */
function makeJob({ tied = true } = {}) {
  const job = {
    id: 'silverRate',
    label: 'Silver Rate Mail',
    steps: STEPS,
    calls: [],
    contexts: [],
    scheduleFails: 0,
    manual: { status: 'ok', saveOk: true, priceDate: null, throws: false },
    hold: null,
    async run(ctx) {
      const mode = ctx.mode || 'schedule';
      const report = ctx.report || (() => {});
      job.calls.push(mode);
      job.contexts.push(ctx);
      if (job.hold) await job.hold;
      if (mode === 'schedule') {
        report('price', 'active');
        if (job.scheduleFails > 0) { job.scheduleFails -= 1; throw new Error('No Kitco price for 08:00 Thai (hour not published yet?)'); }
        report('price', 'done'); report('save', 'skipped'); report('send', 'active'); report('send', 'done'); report('accepted', 'done');
        return { status: 'ok', message: 'Silver 41.41 USD/Oz sent to 2 address(es) | database row 261223 already exists', data: { price: 41.41 }, recipientResults: ACCEPTED };
      }
      if (job.manual.throws) throw new Error('Kitco has no current price (market closed or weekend)');
      if (job.manual.status !== 'ok') return { status: 'skipped', message: 'Database save is off' };
      const wantSave = mode !== 'mail';
      const wantMail = mode !== 'save';
      report('price', 'active'); report('price', 'done');
      if (wantSave) { report('save', 'active'); report('save', job.manual.saveOk ? 'done' : 'failed'); }
      if (wantMail) { report('send', 'active'); report('send', 'done'); report('accepted', 'done'); }
      const result = {
        status: 'ok',
        message: `Silver 41.52 USD/Oz${wantMail ? ' sent to 2 address(es)' : ''}${wantSave ? (job.manual.saveOk ? ' | database saved 261223 (SilverRate 42.00)' : ' | database save failed: x') : ''}`,
        price: { open: 41.52, dateThai: job.manual.priceDate || ctx.dateThai },
        save: wantSave && job.manual.saveOk ? { status: 'saved' } : null,
      };
      if (wantMail) { result.recipientResults = ACCEPTED; result.data = { price: 41.52 }; } // a save-only run has no data (the real job does the same)
      return result;
    },
  };
  if (tied) job.manualRunEndsRound = manualRunEndsRound; // the real rule of the silver job
  return job;
}

/** A scheduler on a temp state file with a clock the test moves (at('2026-12-23T01:03:32Z') = 08:03:32 Thai) */
function setup({ tied = true, jobCfg = CFG.jobs.silverRate } = {}) {
  const job = makeJob({ tied });
  const statePath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'manualrun-')), 'state.json');
  let nowMs = Date.parse('2026-12-23T00:00:00Z');
  const errors = [];
  const log = { log() {}, error: (m) => errors.push(m) };
  const make = () => createScheduler({ jobs: { silverRate: job }, readConfig: () => CFG, statePath, clock: () => new Date(nowMs), log, isEnabled: () => true });
  const scheduler = make();
  return {
    job, scheduler, statePath, errors, make,
    at: (iso) => { nowMs = Date.parse(iso); },
    now: () => nowMs,
    press: (action) => scheduler.runManual({ id: 'silverRate', job, jobCfg, allowedDomains: CFG.allowedDomains, action, user: 'ADMIN' }),
    slot: () => scheduler.getState().jobs.silverRate,
    history: () => scheduler.getState().history,
    stepStates: () => Object.fromEntries(Object.entries(scheduler.getState().jobs.silverRate.steps).map(([k, v]) => [k, v.state])),
  };
}

/** The real case of 2026-12-23: 08:00 fails (no Kitco price yet), the user presses at 08:03 */
async function morningOfThe23rd(action = 'both') {
  const s = setup();
  s.job.scheduleFails = 1;
  s.at('2026-12-23T01:00:02Z');
  await s.scheduler.tick();
  s.startedAt = s.slot().startedAt;
  s.at('2026-12-23T01:03:32Z');
  s.out = await s.press(action);
  return s;
}

async function main() {
  await check('the real case: 08:00 fails, a press at 08:03 ends the round, the 08:05 retry does nothing (also after a restart)', async () => {
    const s = await morningOfThe23rd('both');
    assert.deepStrictEqual(s.job.calls, ['schedule', 'both']);
    assert.match(s.out.note, /^Today's 08:00 round is marked done: the schedule will not run again today\.$/);
    const st = s.slot();
    assert.strictEqual(st.status, 'ok');
    assert.strictEqual(st.attempts, 2);
    assert.strictEqual(st.startedAt, s.startedAt, 'the round keeps the time it started');
    assert.match(st.message, /^Run now "Save and send mail" by ADMIN at 08:03: Silver 41\.52 USD\/Oz sent to 2 address\(es\) \| database saved 261223/);
    assert.strictEqual(st.data.price, 41.52);
    assert.deepStrictEqual(st.recipients, ACCEPTED);
    assert.deepStrictEqual(s.stepStates(), { price: 'done', save: 'done', send: 'done', accepted: 'done' });
    assert.deepStrictEqual(s.history().map((h) => h.status), ['retrying', 'ok']);
    assert.strictEqual(s.history()[1].message, st.message);
    s.at('2026-12-23T01:05:33Z');
    await s.scheduler.tick(); await s.scheduler.tick();
    assert.deepStrictEqual(s.job.calls, ['schedule', 'both'], 'the retry must not send or save again');
    const restarted = s.make(); // the state file is the memory: a restart keeps the round ended
    await restarted.tick();
    assert.deepStrictEqual(s.job.calls, ['schedule', 'both']);
    assert.strictEqual(readState(s.statePath).jobs.silverRate.status, 'ok');
  });

  await check('the page card shows the press: status ok, the real steps, the mail server answers and the price', async () => {
    const s = await morningOfThe23rd('both');
    const view = buildStatus({ config: CFG, configError: null, state: readState(s.statePath), jobs: { silverRate: s.job }, schedulerEnabled: true, nowMs: s.now() }).jobs[0];
    assert.strictEqual(view.status, 'ok');
    assert.strictEqual(view.price, 41.52);
    assert.match(view.message, /^Run now "Save and send mail" by ADMIN at 08:03/);
    assert.deepStrictEqual(view.steps.map((x) => `${x.key}:${x.state}`), ['scheduled:done', 'price:done', 'save:done', 'send:done', 'accepted:done']);
    assert.deepStrictEqual(view.recipients.map((r) => r.result), ['accepted', 'accepted']);
    assert.strictEqual(view.attempts, 2);
  });

  await check('a mail-only press shows the save step as skipped (never as done) and says what the schedule will not do', async () => {
    const s = await morningOfThe23rd('mail');
    assert.strictEqual(s.slot().status, 'ok');
    assert.deepStrictEqual(s.stepStates(), { price: 'done', save: 'skipped', send: 'done', accepted: 'done' });
    assert.match(s.out.note, /marked done.*nothing will be saved to the database unless you press "Save to database"/);
    assert.deepStrictEqual(s.slot().recipients, ACCEPTED);
  });

  await check('a save-only press ends the round too, shows the price and the mail steps as skipped', async () => {
    const s = await morningOfThe23rd('save');
    assert.strictEqual(s.slot().status, 'ok');
    assert.deepStrictEqual(s.stepStates(), { price: 'done', save: 'done', send: 'skipped', accepted: 'skipped' });
    assert.strictEqual(s.slot().data.price, 41.52, 'a save-only result has no data: the price comes from the result');
    assert.deepStrictEqual(s.slot().recipients, []);
    assert.match(s.out.note, /no mail will be sent unless you press "Send mail"/);
    assert.match(s.slot().message, /^Run now "Save to database" by ADMIN at 08:03/);
  });

  await check('mail sent but the database save failed: the mail is out so the round ends, the save step shows failed', async () => {
    const s = setup();
    s.job.scheduleFails = 1;
    s.job.manual.saveOk = false;
    s.at('2026-12-23T01:00:02Z'); await s.scheduler.tick();
    s.at('2026-12-23T01:03:32Z'); await s.press('both');
    assert.strictEqual(s.slot().status, 'ok');
    assert.deepStrictEqual(s.stepStates(), { price: 'done', save: 'failed', send: 'done', accepted: 'done' });
    s.at('2026-12-23T01:05:33Z'); await s.scheduler.tick();
    assert.deepStrictEqual(s.job.calls, ['schedule', 'both'], 'no second mail');
  });

  await check('a press before the round time changes nothing for the round: 08:00 still runs, the press has one history line', async () => {
    const s = setup();
    s.at('2026-12-24T00:50:00Z'); // 07:50 Thai
    const out = await s.press('mail');
    assert.match(out.note, /^Pressed before 08:00: the scheduled round still runs at 08:00\.$/);
    assert.strictEqual(s.slot(), undefined, 'no state is created for the round');
    assert.strictEqual(s.history().length, 1);
    assert.strictEqual(s.history()[0].status, 'ok');
    assert.match(s.history()[0].message, /^Run now "Send mail" by ADMIN at 07:50/);
    s.at('2026-12-24T01:00:05Z'); await s.scheduler.tick();
    assert.deepStrictEqual(s.job.calls, ['mail', 'schedule']);
    assert.strictEqual(s.slot().status, 'ok');
  });

  await check('a press while the scheduled round is working is refused (409) and does not run; the lock is freed afterwards', async () => {
    const s = setup();
    let release;
    s.job.hold = new Promise((resolve) => { release = resolve; });
    s.at('2026-12-25T01:00:02Z');
    const ticking = s.scheduler.tick(); // the scheduled run is now waiting inside the job
    assert.strictEqual(s.scheduler.isRunning('silverRate'), true);
    await assert.rejects(s.press('both'), (err) => err.status === 409 && /scheduled round of this job is working/.test(err.message));
    assert.deepStrictEqual(s.job.calls, ['schedule'], 'the refused press did not run');
    release();
    await ticking;
    assert.strictEqual(s.scheduler.isRunning('silverRate'), false);
    assert.strictEqual(s.slot().status, 'ok');
  });

  await check('while a press is working the scheduler starts nothing and a second press is refused; afterwards the round is ended', async () => {
    const s = setup();
    let release;
    s.job.hold = new Promise((resolve) => { release = resolve; });
    s.at('2026-12-25T01:03:00Z');
    const pressing = s.press('both');
    assert.strictEqual(s.scheduler.isRunning('silverRate'), true);
    await s.scheduler.tick(); // 08:03: the round is due, but the job is busy
    assert.deepStrictEqual(s.job.calls, ['both']);
    await assert.rejects(s.press('mail'), (err) => err.status === 409);
    release();
    await pressing;
    assert.strictEqual(s.scheduler.isRunning('silverRate'), false);
    assert.strictEqual(s.slot().status, 'ok');
    await s.scheduler.tick();
    assert.deepStrictEqual(s.job.calls, ['both'], 'the round is ended: the next tick runs nothing');
  });

  await check('a skipped press or a press that throws does not end the round: nothing is written, the lock is freed, the retry still runs', async () => {
    const s = setup();
    s.job.scheduleFails = 1;
    s.at('2026-12-26T01:00:02Z'); await s.scheduler.tick(); // attempt 1 fails
    s.job.manual.status = 'skipped';
    const skipped = await s.press('save');
    assert.strictEqual(skipped.note, '');
    assert.strictEqual(skipped.result.status, 'skipped');
    s.job.manual.status = 'ok';
    s.job.manual.throws = true;
    await assert.rejects(s.press('both'), /no current price/);
    assert.strictEqual(s.scheduler.isRunning('silverRate'), false);
    assert.strictEqual(s.slot().status, 'retrying');
    assert.strictEqual(s.history().length, 1, 'only the failed attempt is in the history');
    s.at('2026-12-26T01:01:10Z'); await s.scheduler.tick();
    assert.deepStrictEqual(s.job.calls, ['schedule', 'save', 'both', 'schedule']);
    assert.strictEqual(s.slot().status, 'ok');
    assert.strictEqual(s.slot().attempts, 2);
  });

  await check('a press whose price is not from today is written to the history but does not end the round', async () => {
    const s = setup();
    s.job.scheduleFails = 1;
    s.at('2026-12-26T01:00:02Z'); await s.scheduler.tick();
    s.job.manual.priceDate = '2026-12-25';
    s.at('2026-12-26T01:03:00Z');
    const out = await s.press('both');
    assert.match(out.note, /^Not counted as today's round, so the scheduled round still runs\.$/);
    assert.strictEqual(s.slot().status, 'retrying');
    assert.strictEqual(s.history().length, 2);
    s.at('2026-12-26T01:04:10Z'); await s.scheduler.tick();
    assert.strictEqual(s.job.calls[s.job.calls.length - 1], 'schedule', 'the schedule still sends its own mail');
  });

  await check('a press after the round is already ok adds a history line only: the card keeps the scheduled run', async () => {
    const s = setup();
    s.at('2026-12-27T01:00:02Z'); await s.scheduler.tick();
    const before = JSON.stringify(s.slot());
    s.at('2026-12-27T02:30:00Z');
    const out = await s.press('mail');
    assert.match(out.note, /^Today's 08:00 round was already done, so this was an extra run\.$/);
    assert.strictEqual(JSON.stringify(s.slot()), before);
    assert.strictEqual(s.history().length, 2);
    assert.match(s.history()[1].message, /^Run now "Send mail" by ADMIN at 09:30/);
  });

  await check('a job without manualRunEndsRound works as before: no lock, no report, nothing written, no note', async () => {
    const s = setup({ tied: false });
    let release;
    s.job.hold = new Promise((resolve) => { release = resolve; });
    s.at('2026-12-28T01:00:02Z');
    const ticking = s.scheduler.tick();
    const pressing = s.press('mail'); // not refused although the round is working
    release();
    await ticking;
    const out = await pressing;
    assert.strictEqual(out.note, '');
    assert.strictEqual(s.job.contexts[1].report, undefined);
    assert.strictEqual(s.job.contexts[1].mode, 'mail');
    assert.strictEqual(s.history().length, 1, 'only the scheduled run is in the history');
    assert.strictEqual(s.slot().message.startsWith('Silver 41.41'), true);
  });

  await check('a turned-off job: the press gets a history line but the round is not touched', async () => {
    const s = setup({ jobCfg: { ...CFG.jobs.silverRate, enabled: false } });
    s.at('2026-12-29T01:03:00Z');
    const out = await s.press('both');
    assert.strictEqual(out.note, '');
    assert.strictEqual(s.slot(), undefined);
    assert.strictEqual(s.history().length, 1);
  });

  await check('if writing the state fails after the press worked, the user still gets the result and the lock is freed', async () => {
    const s = setup();
    s.job.manualRunEndsRound = () => { throw new Error('boom'); };
    s.at('2026-12-30T01:03:00Z');
    const out = await s.press('both');
    assert.strictEqual(out.result.status, 'ok');
    assert.match(out.note, /could not be written to the page/);
    assert.strictEqual(s.scheduler.isRunning('silverRate'), false);
    assert.strictEqual(s.errors.length, 1);
    assert.match(s.errors[0], /boom/);
  });

  await check('manualRunEndsRound (silver rate): only a press that really did its work counts', () => {
    const today = '2026-12-23';
    const mailed = { status: 'ok', price: { open: 41.52, dateThai: today }, recipientResults: [{ address: 'a@x', field: 'to', result: 'accepted' }], save: { status: 'saved' } };
    assert.strictEqual(manualRunEndsRound({ action: 'both', result: mailed, dateThai: today }), true);
    assert.strictEqual(manualRunEndsRound({ action: 'mail', result: { ...mailed, save: null }, dateThai: today }), true);
    assert.strictEqual(manualRunEndsRound({ action: 'both', result: { ...mailed, save: null }, dateThai: today }), true, 'the mail decides; a failed save stays visible on the card');
    assert.strictEqual(manualRunEndsRound({ action: 'save', result: { status: 'ok', price: mailed.price, save: { status: 'saved' } }, dateThai: today }), true);
    assert.strictEqual(manualRunEndsRound({ action: 'save', result: { status: 'skipped', price: mailed.price, save: null }, dateThai: today }), false, 'save is off or nothing was written');
    assert.strictEqual(manualRunEndsRound({ action: 'save', result: { status: 'ok', price: mailed.price, save: { status: 'skipped' } }, dateThai: today }), false);
    assert.strictEqual(manualRunEndsRound({ action: 'mail', result: { status: 'ok', price: mailed.price }, dateThai: today }), false, 'no mail server answer');
    assert.strictEqual(manualRunEndsRound({ action: 'mail', result: { ...mailed, recipientResults: [{ address: 'a@x', field: 'to', result: 'rejected' }] }, dateThai: today }), false);
    assert.strictEqual(manualRunEndsRound({ action: 'both', result: { ...mailed, price: { open: 41.52, dateThai: '2026-12-22' } }, dateThai: today }), false, 'not today\'s price');
    assert.strictEqual(manualRunEndsRound({ action: 'both', result: { ...mailed, status: 'skipped' }, dateThai: today }), false);
    assert.strictEqual(manualRunEndsRound({ action: 'both', result: null, dateThai: today }), false);
  });

  console.log(`\n${passed} checks passed`);
  process.exit(process.exitCode || 0); // the job module may hold handles (database pool): leave at once
}

main().catch((err) => { console.error(err); process.exit(1); });
