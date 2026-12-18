/**
 * Every Auto Job the backend knows. A job module exports:
 *   id, label, steps: [{ key, label }]  (steps after the automatic "Scheduled time" step)
 *   run({ jobConfig, allowedDomains, dateThai, report, test?, dryRun?, overrides? })
 * To add a job: write jobs/<name>Job.js, list it here, add its block to config/autoJobs.json.
 */
const silverRate = require('./silverRateJob');
const approveDate = require('./approveDateJob');
const salesTarget = require('./salesTargetJob');

module.exports = { [silverRate.id]: silverRate, [approveDate.id]: approveDate, [salesTarget.id]: salesTarget };
