/**
 * Test of the Bangkok Bank Buying TT rate used for Curr_Usd (silver rate job).
 *
 * Usage (from the backend folder):
 *   node scripts/test-bank-rate.js                 -> offline checks only (no network, no database)
 *   node scripts/test-bank-rate.js --live          -> also asks for the rate once (Bangkok Bank API with BBL_API_KEY, else AllRatesToday with ALLRATES_API_KEY) and prints it
 *   node scripts/test-bank-rate.js --plan --lf=41.86
 *       -> also shows the database row the job WOULD write for that Kitco price, with the API rate (SELECT only, nothing is written)
 *
 * Never prints the API key. No mail is sent and no run history is written.
 */
const assert = require('assert');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const { getBblTtBuying, parseBblBoard, parseBblLatest, jumpProblem } = require('../services/bankRateService');

// Rows as the Bangkok Bank GetLatestfxrates API gives them (padded text), from its answer of 24/12/2026
const row = (family, tt, extra = {}) => ({ ID: '31334', Family: family, BuyingRates: '33.51     ', SightBill: '33.74     ', Bill_DD_TT: '34.14     ', TT: tt, Ddate: '24/12/2026', Update: '3', DTime: '10:40     ', ...extra });
const BBL_SAMPLE = [row('USD1', ''), row('USD5', ''), row('USD50', '33.84     '), row('GBP', '42.97500  ')];

function offlineChecks() {
  const sample = { bank: 'bbl', ccy: 'USD', basis: 'Buying TT, selling bill/DD/TT', bank_updated_at: '21/12/2026 15:00 (update 5)', buy: 34.06, sell: 34.36 };
  assert.deepStrictEqual(parseBblBoard(sample), { rate: 34.06, bankUpdatedAt: '21/12/2026 15:00 (update 5)' });
  assert.strictEqual(parseBblBoard({ data: sample }).rate, 34.06, 'board inside "data"');
  assert.strictEqual(parseBblBoard({ rates: [{ ccy: 'EUR', buy: 37 }, sample] }).rate, 34.06, 'USD picked from a list');
  assert.strictEqual(parseBblBoard({ ...sample, buy: '33.99' }).rate, 33.99, 'text number');
  assert.throws(() => parseBblBoard({ error: 'x' }), /no "buy" field/);
  assert.throws(() => parseBblBoard({ ...sample, buy: 0 }), /not a usable/);
  assert.throws(() => parseBblBoard({ ...sample, buy: 3399 }), /not a usable/);
  assert.throws(() => parseBblBoard({ ...sample, basis: 'Buying notes' }), /unexpected rate basis/);
  assert.deepStrictEqual(parseBblLatest(BBL_SAMPLE), { rate: 33.84, bankUpdatedAt: '24/12/2026 10:40 (update 3)' }, 'USD50 TT, not a bank-note row');
  assert.throws(() => parseBblLatest({ error: 'x' }), /not a list/);
  assert.throws(() => parseBblLatest([row('GBP', '42.9')]), /no USD50 row/);
  assert.throws(() => parseBblLatest([row('USD50', '-         ')]), /not a usable/);
  assert.throws(() => parseBblLatest([row('USD50', '')]), /not a usable/);
  assert.throws(() => parseBblLatest([row('USD50', '3384')]), /not a usable/);
  assert.throws(() => parseBblLatest([row('USD50', '33.84', { Ddate: '2026-12-24' })]), /unexpected rate date/);
  assert.strictEqual(jumpProblem(34.06, 33.95), '', 'small move is fine');
  assert.ok(jumpProblem(36.5, 33.95), 'move over 3% is refused');
  assert.strictEqual(jumpProblem(34.06, null), '', 'no earlier row: nothing to compare');
  console.log('offline checks: all passed');
}

async function main() {
  const args = process.argv.slice(2);
  offlineChecks();

  if (args.includes('--live') || args.includes('--plan')) {
    const bank = await getBblTtBuying({ fresh: true });
    console.log(`${bank.via}: Buying TT = ${bank.rate.toFixed(2)}  (bank stamp: ${bank.bankUpdatedAt})${bank.viaNote}`);
  }

  if (args.includes('--plan')) {
    const { todayThai } = require('../services/silverPriceService');
    const { loadConfig } = require('../jobs/jobConfig');
    const silverRateJob = require('../jobs/silverRateJob');
    const { readDbWriteConfig, planSilverRateRow } = require('../services/silverRateDbService');
    const lfArg = args.find((a) => a.startsWith('--lf='));
    const londonFix = lfArg ? Number(lfArg.slice(5)) : NaN;
    if (!Number.isFinite(londonFix)) throw new Error('--plan needs --lf=<Kitco price>, e.g. --lf=41.86');
    const cfg = readDbWriteConfig(loadConfig().jobs[silverRateJob.id]);
    const plan = await planSilverRateRow({ dateThai: todayThai(), londonFix, cfg, force: true, bankRate: () => getBblTtBuying() });
    console.log(plan.ok ? `Row that would be written: ${JSON.stringify(plan.row)}\nTT note: ${plan.usdNote}` : `No row: ${plan.reason}`);
  }
}

main().catch((err) => { console.error(`FAILED: ${err.message}`); process.exitCode = 1; });
