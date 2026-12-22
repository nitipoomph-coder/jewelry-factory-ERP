/**
 * Checks of the shared run-days helper (jobs/runDays.js). No database, no mail, no files.
 *
 *   node scripts/test-run-days.js
 */
const assert = require('assert');
const { weekdayOf, hasRunDays, isRunDay, nextRunDay, runDaysLabel } = require('../jobs/runDays');
const { createScheduler } = require('../jobs/scheduler');
const { buildStatus } = require('../jobs/statusView');
const registry = require('../jobs/registry');

let passed = 0;
function check(name, fn) {
  return Promise.resolve().then(fn).then(() => { passed += 1; console.log(`ok   ${name}`); }, (err) => { console.error(`FAIL ${name}: ${err.message}`); process.exitCode = 1; });
}

const everyDay = { id: 'a' };
const friday = { id: 'f', runDays: [5] };
const weekdays = { id: 'w', runDays: [1, 2, 3, 4, 5] };
const monThu = { id: 'm', runDays: [4, 1] };
const days = ['14', '15', '16', '17', '18', '19', '20']; // Mon 14 Dec 2026 ... Sun 20 Dec 2026

async function main() {
  await check('weekdayOf: 0 = Sunday ... 6 = Saturday, from the date alone', () => {
    assert.strictEqual(weekdayOf('2026-12-18'), 5);
    assert.strictEqual(weekdayOf('2026-12-19'), 6);
    assert.strictEqual(weekdayOf('2026-12-20'), 0);
    assert.strictEqual(weekdayOf('2026-12-21'), 1);
  });
  await check('a job without runDays works every day', () => {
    assert.strictEqual(hasRunDays(everyDay), false);
    for (const d of days) assert.strictEqual(isRunDay(everyDay, `2026-12-${d}`), true);
    assert.strictEqual(nextRunDay(everyDay, '2026-12-18'), null);
    assert.strictEqual(runDaysLabel(everyDay), 'every day');
  });
  await check('isRunDay: Friday only, Monday to Friday', () => {
    assert.deepStrictEqual(days.map((d) => isRunDay(friday, `2026-12-${d}`)), [false, false, false, false, true, false, false]);
    assert.deepStrictEqual(days.map((d) => isRunDay(weekdays, `2026-12-${d}`)), [true, true, true, true, true, false, false]);
  });
  await check('nextRunDay is always after the given date (also across a month and a year)', () => {
    assert.strictEqual(nextRunDay(friday, '2026-12-18'), '2026-12-25', 'on a run day: the next one, not today');
    assert.strictEqual(nextRunDay(friday, '2026-12-21'), '2026-12-25');
    assert.strictEqual(nextRunDay(friday, '2026-12-25'), '2027-01-01');
    assert.strictEqual(nextRunDay(weekdays, '2026-12-18'), '2026-12-21', 'Friday -> Monday');
    assert.strictEqual(nextRunDay(weekdays, '2026-12-19'), '2026-12-21');
    assert.strictEqual(nextRunDay(monThu, '2026-12-21'), '2026-12-24');
  });
  await check("runDaysLabel: made from the days, or the job's own words", () => {
    assert.strictEqual(runDaysLabel(friday), 'Fridays');
    assert.strictEqual(runDaysLabel(monThu), 'Mondays and Thursdays');
    assert.strictEqual(runDaysLabel(weekdays), 'Mondays, Tuesdays, Wednesdays, Thursdays and Fridays');
    assert.strictEqual(runDaysLabel({ id: 'x', runDays: [1, 2, 3, 4, 5], runDaysLabel: 'working days' }), 'working days');
  });
  await check('a bad runDays is refused (a typo must not make a silent job)', () => {
    for (const bad of [[], [7], [-1], ['5'], [1.5], 5, null]) assert.throws(() => hasRunDays({ id: 'bad', runDays: bad }), /runDays must be a list of day numbers 0-6/, JSON.stringify(bad));
    assert.throws(() => createScheduler({ jobs: { bad: { id: 'bad', runDays: [9] } }, readConfig: () => ({ jobs: {} }), statePath: 'unused.json', log: { log() {}, error() {} } }), /job "bad"/);
  });
  await check('every job in the registry has a valid runDays or none', () => {
    for (const [id, job] of Object.entries(registry)) hasRunDays(job, id);
    assert.deepStrictEqual(registry.salesTarget.runDays, [5]);
  });
  await check('status view: a job with runDays is idle on other days, a job without is unchanged', () => {
    const cfgOf = (id) => ({ allowedDomains: ['@clljewelry.com'], jobs: { [id]: { enabled: true, time: '08:00', to: ['a@clljewelry.com'] } } });
    const run = () => ({ status: 'ok' });
    // Monday 21 Dec 2026, 08:00 Thai is 01:00 UTC; the check runs at 07:00 Thai, before the job time
    const mk = (job) => buildStatus({ config: cfgOf(job.id), configError: null, state: { jobs: {}, history: [] }, jobs: { [job.id]: { ...job, label: 'X', steps: [], run } }, schedulerEnabled: true, nowMs: Date.parse('2026-12-20T23:59:00Z') }).jobs[0];
    assert.strictEqual(mk(weekdays).status, 'waiting', 'Monday 06:59 Thai is a run day and the time has not come: waiting');
    assert.strictEqual(mk(friday).status, 'idle');
    assert.strictEqual(mk(everyDay).status, 'waiting');
  });
  console.log(`\n${passed} checks passed`);
  process.exit(process.exitCode || 0); // the job modules in the registry may open handles (database pool)
}

main().catch((err) => { console.error(err); process.exit(1); });
