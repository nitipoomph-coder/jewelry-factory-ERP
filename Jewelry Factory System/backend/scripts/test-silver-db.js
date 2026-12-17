/**
 * Manual test of the "Save rate to database" step of the silver rate job.
 *
 * Usage (from the backend folder):
 *   node scripts/test-silver-db.js --lf=41.01 --usd=33.90     -> show the row that WOULD be written (SELECT only)
 *   node scripts/test-silver-db.js 2026-12-16                 -> same, reading the Kitco 08:00 price for that Thai date
 *   node scripts/test-silver-db.js --lf=41.01 --usd=33.90 --write
 *       -> really INSERT + UPDATE Mat_CllRange (one transaction). Needs dbWrite.enabled=true in config/autoJobs.json
 *          and DB_HOST listed in dbWrite.allowedHosts. Leaves a real row behind: delete it by hand afterwards.
 *
 * Without --usd the Curr_Usd is carried forward from the latest row that has one (what the job does).
 * No mail is sent and no run history is written.
 */
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const { todayThai, isIsoDate, getSilverAt0800Thai } = require('../services/silverPriceService');
const { loadConfig } = require('../jobs/jobConfig');
const silverRateJob = require('../jobs/silverRateJob');
const { readDbWriteConfig, planSilverRateRow, saveSilverRateRow } = require('../services/silverRateDbService');

function flag(args, name) {
  const found = args.find((a) => a.startsWith(`--${name}=`));
  return found === undefined ? undefined : found.slice(name.length + 3);
}

async function main() {
  const args = process.argv.slice(2);
  const write = args.includes('--write');
  const dateThai = args.find((a) => !a.startsWith('--')) || todayThai();
  if (!isIsoDate(dateThai)) throw new Error(`Date must be YYYY-MM-DD, got "${dateThai}"`);

  const jobConfig = loadConfig().jobs[silverRateJob.id];
  if (!jobConfig) throw new Error(`config/autoJobs.json has no "${silverRateJob.id}" job`);
  const cfg = readDbWriteConfig(jobConfig);

  const lfArg = flag(args, 'lf');
  const usdArg = flag(args, 'usd');
  let londonFix;
  if (lfArg !== undefined) {
    londonFix = Number(lfArg);
    console.log(`Londonfix (typed): ${londonFix}`);
  } else {
    console.log(`Reading Kitco 08:00 Thai price for ${dateThai} ...`);
    londonFix = (await getSilverAt0800Thai(dateThai)).open;
    console.log(`Londonfix (Kitco): ${londonFix}`);
  }
  const currUsd = usdArg === undefined ? undefined : Number(usdArg);
  if (currUsd !== undefined && !(currUsd > 0)) throw new Error(`--usd must be a positive number, got "${usdArg}"`);

  console.log(`DB_HOST: ${process.env.DB_HOST} | offset above fix: ${cfg.offset} | modify user: ${cfg.modifyUser}`);
  const plan = await planSilverRateRow({ dateThai, londonFix, cfg, currUsd });
  if (!plan.ok) {
    console.log(`\nNothing would be written: ${plan.reason}`);
    return;
  }
  console.log('\nRow that would be written to CostDB.dbo.Info_UpMatCurr:');
  console.table([plan.row]);
  console.log(`Then Mat_CllRange: every row Fixprc=0, Londonfix=''; the row with RangePrice ${plan.row.SilverRate} gets Fixprc=1, Londonfix='${plan.row.Londonfix.toFixed(2)}'.`);

  if (!write) {
    console.log('\n--- DRY RUN: nothing written (add --write to really save) ---');
    return;
  }
  const result = await saveSilverRateRow(plan.row, cfg);
  console.log(result.saved ? '\n✅ Saved (one transaction).' : `\nNot saved: ${result.reason}`);
}

main()
  .catch((err) => {
    console.error(`❌ ${err.message}`);
    process.exitCode = 1;
  })
  .finally(() => process.exit());
