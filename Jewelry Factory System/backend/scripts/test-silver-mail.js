/**
 * Manual test of the silver rate job: email the 08:00 (Thailand) silver rate from Kitco.
 *
 * Usage (from the backend folder):
 *   node scripts/test-silver-mail.js                          -> today (Thai date), send to the config recipients
 *   node scripts/test-silver-mail.js 2026-12-11               -> that Thai date
 *   node scripts/test-silver-mail.js --dry-run                -> print only, send nothing
 *   node scripts/test-silver-mail.js --to=a@clljewelry.com --cc=b@clljewelry.com,c@clljewelry.com --bcc=d@clljewelry.com
 *       -> override recipients for this run (company addresses only); --cc= (empty) clears CC
 *
 * Recipients come from config/autoJobs.json -> jobs.silverRate unless overridden.
 * The subject starts with [TEST]. No database access, no schedule, no run history is written.
 */
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const { todayThai, isIsoDate } = require('../services/silverPriceService');
const { loadConfig } = require('../jobs/jobConfig');
const silverRateJob = require('../jobs/silverRateJob');

function flag(args, name) {
  const found = args.find((a) => a.startsWith(`--${name}=`));
  return found === undefined ? undefined : found.slice(name.length + 3);
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const dateThai = args.find((a) => !a.startsWith('--')) || todayThai();
  if (!isIsoDate(dateThai)) throw new Error(`Date must be YYYY-MM-DD, got "${dateThai}"`);

  const config = loadConfig();
  const jobConfig = config.jobs[silverRateJob.id];
  if (!jobConfig) throw new Error(`config/autoJobs.json has no "${silverRateJob.id}" job`);

  const overrides = {};
  for (const field of ['to', 'cc', 'bcc']) {
    const value = flag(args, field);
    if (value !== undefined) overrides[field] = value;
  }

  console.log(`🔎 Reading Kitco silver price for 08:00 Thai on ${dateThai} ...`);
  const result = await silverRateJob.run({
    jobConfig,
    allowedDomains: config.allowedDomains,
    dateThai,
    test: true,
    dryRun,
    overrides,
  });

  const r = result.recipientLists;
  console.log(`   To:  ${r.to.join(', ')}`);
  console.log(`   CC:  ${r.cc.length ? r.cc.join(', ') : '(none)'}`);
  console.log(`   BCC: ${r.bcc.length ? r.bcc.join(', ') : '(none)'}`);
  if (result.email) console.log(`   Subject: ${result.email.subject}`);

  if (result.status === 'dry-run') {
    console.log('\n--- DRY RUN: email not sent ---\n');
    console.log(result.email.text);
    return;
  }
  console.log(`${result.status === 'ok' ? '📨' : 'ℹ️'} ${result.message}`);
}

// The job now reads the database for the charts, so the connection pool would keep the process alive: exit explicitly.
main()
  .catch((err) => {
    console.error(`❌ ${err.message}`);
    process.exitCode = 1;
  })
  .finally(() => process.exit());
