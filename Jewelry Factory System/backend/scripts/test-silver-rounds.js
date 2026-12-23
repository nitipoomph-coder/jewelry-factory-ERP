/**
 * Checks of the silver rate rounds (jobs/silverRateJob.js: roundPlan, savedSince, run with `round`):
 * jobs.silverRate.times ["08:00", "09:00"] -> the 08:00 round reads the 08:00 price and saves only when the day has no row;
 * the 09:00 round reads the 09:00 price and adds one more row, but not a second one of its own (a mail retry after its save).
 * Kitco, the database, the bank rate and the mail are replaced by stubs before the job is loaded: no network, no database, no mail.
 *
 *   node scripts/test-silver-rounds.js     exits with 1 on the first failed check
 */
const assert = require('assert');

// Stubs: the job takes these functions when it is loaded, so they are replaced first
const calls = { priceTimes: [], saves: [], mails: 0 };
let dayRows = [];
const priceService = require('../services/silverPriceService');
priceService.getSilverAtThai = async (dateThai, timeThai) => {
  calls.priceTimes.push(timeThai);
  return { dateThai, timeThai, open: timeThai === '09:00' ? 41.6 : 41.5, change: 0.1, changePercent: 0.24 };
};
const dbService = require('../services/silverRateDbService');
dbService.readDbWriteConfig = () => ({ enabled: true });
dbService.readDayRows = async () => { if (dayRows === 'fail') throw new Error('db down (stub)'); return dayRows; };
dbService.recordSilverRate = async ({ londonFix, force }) => {
  calls.saves.push({ londonFix, force });
  return { status: 'saved', message: `saved (stub, force ${force})` };
};
require('../services/silverHistoryService').getLondonFixHistory = async () => null;
require('./../jobs/silverMailOptions').isBahtTableOn = () => false;
require('../jobs/sendJobMail').sendJobMail = async () => {
  calls.mails += 1;
  return { acceptedCount: 1, recipientResults: [{ address: 'stub', result: 'accepted' }], warning: '' };
};
const { run, roundPlan, savedSince } = require('../jobs/silverRateJob');

const DAY = '2026-12-24'; // a Thursday
const JOB = { priceTime: '08:00', to: ['reader@clljewelry.com'] };
const ROUND_8 = { time: '08:00', index: 0, count: 2, times: ['08:00', '09:00'] };
const ROUND_9 = { time: '09:00', index: 1, count: 2, times: ['08:00', '09:00'] };
const runRound = (round) => run({ jobConfig: JOB, allowedDomains: ['clljewelry.com'], dateThai: DAY, round });
const reset = (rows) => { dayRows = rows; calls.priceTimes = []; calls.saves = []; calls.mails = 0; };

let passed = 0;
async function check(name, fn) {
  await fn();
  passed += 1;
  console.log(`ok   ${name}`);
}

async function main() {
  await check('roundPlan: one time (no round) and the first round read priceTime and do not force a row', () => {
    assert.deepStrictEqual(roundPlan(JOB, undefined), { priceTime: '08:00', later: false });
    assert.deepStrictEqual(roundPlan(JOB, ROUND_8), { priceTime: '08:00', later: false });
  });
  await check('roundPlan: the 09:00 round reads the 09:00 price and adds a row', () => {
    assert.deepStrictEqual(roundPlan(JOB, ROUND_9), { priceTime: '09:00', later: true, since: '09:00' });
    assert.strictEqual(roundPlan(JOB, { time: '09:30', index: 1 }).priceTime, '09:00'); // Kitco has whole hours only
  });
  await check('savedSince: a row at or after the round time counts, an earlier one does not', () => {
    assert.strictEqual(savedSince([{ time: '08:03:54' }], '09:00'), null);
    assert.deepStrictEqual(savedSince([{ time: '08:03:54' }, { time: '09:00:40' }], '09:00'), { time: '09:00:40' });
    assert.strictEqual(savedSince(null, '09:00'), null);
  });
  await check('run 08:00 round: 08:00 price, save without force, one mail', async () => {
    reset([]);
    const result = await runRound(ROUND_8);
    assert.deepStrictEqual(calls.priceTimes, ['08:00']);
    assert.deepStrictEqual(calls.saves, [{ londonFix: 41.5, force: false }]);
    assert.strictEqual(calls.mails, 1);
    assert.strictEqual(result.status, 'ok');
  });
  await check('run 09:00 round, the day has the 08:00 row: 09:00 price, adds a row (force), one mail', async () => {
    reset([{ time: '08:03:54' }]);
    const result = await runRound(ROUND_9);
    assert.deepStrictEqual(calls.priceTimes, ['09:00']);
    assert.deepStrictEqual(calls.saves, [{ londonFix: 41.6, force: true }]);
    assert.strictEqual(calls.mails, 1);
    assert.match(result.message, /^Silver 41\.60 USD\/Oz sent/);
  });
  await check('run 09:00 round again (retry after its row was saved): no second row, the mail still goes', async () => {
    reset([{ time: '08:03:54' }, { time: '09:00:40' }]);
    const result = await runRound(ROUND_9);
    assert.deepStrictEqual(calls.saves, []);
    assert.strictEqual(calls.mails, 1);
    assert.match(result.message, /database skipped: a row was already saved at 09:00:40 today/);
  });
  await check('run 09:00 round, the day rows cannot be read: no save, the mail still goes', async () => {
    reset('fail');
    const result = await runRound(ROUND_9);
    assert.deepStrictEqual(calls.saves, []);
    assert.strictEqual(calls.mails, 1);
    assert.match(result.message, /database save failed: db down/);
  });
  console.log(`\n${passed} checks passed`);
}

main().catch((err) => {
  console.error(`FAIL ${err.message}`);
  process.exit(1);
});
