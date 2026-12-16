/**
 * Backfill past silver rate rows (test data) into CostDB.dbo.Info_UpMatCurr, so the mail charts have history.
 * ITSP test server only: uses the same dbWrite guard as the daily save.
 *
 * Usage (from the backend folder):
 *   node scripts/backfill-silver-rows.js --from=2025-12-16 --to=2026-12-15 --usd=33.90
 *       -> shows what would be written (SELECT + Kitco read only)
 *   node scripts/backfill-silver-rows.js --from=... --to=... --usd=33.90 --write
 *       -> really INSERTs the rows in ONE transaction. Needs dbWrite.enabled=true in config/autoJobs.json.
 *
 * Each row: Londonfix = Kitco 08:00 Thai price of that day, SilverRate/Mat_SilverPrc by the daily-save rules,
 * Curr_Usd = --usd (no real history is known), Modify_Datetime = 08:00 of that day. Days that already have a row,
 * days without a Kitco price (weekends, holidays) and days without a Mat_CllRange row are skipped.
 * Mat_CllRange is NOT changed. These are generated test rows, not what the staff keyed.
 */
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const { isIsoDate, shiftDate, fetchHourlyBars } = require('../services/silverPriceService');
const { loadConfig } = require('../jobs/jobConfig');
const silverRateJob = require('../jobs/silverRateJob');
const { readDbWriteConfig, assertWriteAllowed, planHistoricalRows, saveHistoricalRows } = require('../services/silverRateDbService');

const CHUNK_DAYS = 40; // hourly bars: 40 days is about 960 bars per Kitco request

function flag(args, name) {
  const found = args.find((a) => a.startsWith(`--${name}=`));
  return found === undefined ? undefined : found.slice(name.length + 3);
}

// Thai date -> Kitco 08:00 Thai price (open of the 01:00 UTC bar)
async function kitcoOpens(from, to) {
  const opens = new Map();
  for (let start = from; start <= to; start = shiftDate(start, CHUNK_DAYS + 1)) {
    const end = shiftDate(start, CHUNK_DAYS) < to ? shiftDate(start, CHUNK_DAYS) : to;
    const bars = await fetchHourlyBars(start, end);
    for (const bar of bars) {
      const at = new Date(bar.stamp);
      if (at.getUTCHours() === 1 && typeof bar.open === 'number' && bar.open > 0) opens.set(at.toISOString().slice(0, 10), bar.open);
    }
  }
  return opens;
}

async function main() {
  const args = process.argv.slice(2);
  const write = args.includes('--write');
  const from = flag(args, 'from');
  const to = flag(args, 'to');
  const usd = Number(flag(args, 'usd'));
  if (!isIsoDate(from) || !isIsoDate(to) || from > to) throw new Error('Give --from=YYYY-MM-DD and --to=YYYY-MM-DD (from <= to)');
  if (!(usd > 0)) throw new Error('Give --usd=<positive number>, e.g. --usd=33.90');

  const jobConfig = loadConfig().jobs[silverRateJob.id];
  const cfg = readDbWriteConfig(jobConfig);
  console.log(`DB_HOST: ${process.env.DB_HOST} | ${from} .. ${to} | Curr_Usd ${usd} | offset ${cfg.offset} | user ${cfg.modifyUser}`);

  console.log('Reading Kitco 08:00 Thai prices ...');
  const opens = await kitcoOpens(from, to);
  const days = [];
  let noBar = 0;
  for (let d = from; d <= to; d = shiftDate(d, 1)) {
    const weekday = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    if (opens.has(d)) days.push({ dateThai: d, londonFix: opens.get(d) });
    else noBar += 1;
  }
  console.log(`Kitco prices for ${days.length} weekdays (${noBar} weekdays without a Kitco bar, e.g. holidays)`);

  const plan = await planHistoricalRows({ days, cfg, currUsd: usd });
  const reasons = {};
  for (const s of plan.skipped) reasons[s.reason] = (reasons[s.reason] || 0) + 1;
  console.log(`Rows to write: ${plan.rows.length} | skipped: ${plan.skipped.length}`, plan.skipped.length ? reasons : '');
  if (plan.rows.length) {
    const lfs = plan.rows.map((r) => r.Londonfix);
    console.log(`First ${plan.rows[0].dateThai} Londonfix ${plan.rows[0].Londonfix} -> SilverRate ${plan.rows[0].SilverRate}`);
    console.log(`Last  ${plan.rows[plan.rows.length - 1].dateThai} Londonfix ${plan.rows[plan.rows.length - 1].Londonfix} -> SilverRate ${plan.rows[plan.rows.length - 1].SilverRate}`);
    console.log(`Londonfix range ${Math.min(...lfs)} .. ${Math.max(...lfs)}`);
  }

  if (!write) {
    console.log('\n--- DRY RUN: nothing written (add --write to really save) ---');
    return;
  }
  assertWriteAllowed(cfg);
  const result = await saveHistoricalRows(plan.rows, cfg);
  console.log(`\n✅ Saved ${result.saved} rows (one transaction). Mat_CllRange was not changed.`);
}

main()
  .catch((err) => {
    console.error(`❌ ${err.message}`);
    process.exitCode = 1;
  })
  .finally(() => process.exit());
