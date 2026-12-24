/**
 * Auto Jobs configuration loader.
 *
 * File: backend/config/autoJobs.json (real recipients, not in git) - copy from autoJobs.example.json.
 * Data boundary: no database access. Only company addresses (allowedDomains) are accepted.
 * Test mails: go ONLY to the test address (a test script's --to=, else the address set on the Auto Jobs page, else top-level "testTo"
 * in the config; see testOverrides), never to the job's real to / cc / bcc, and look exactly like the real mail (no "[TEST]" in the
 * subject; decided 2026-12-22). See recipientsFor.
 */
const fs = require('fs');
const path = require('path');
const { toAddressList } = require('../services/mailService');
const { parseWholeHour } = require('../services/silverPriceService');
const { parseTime } = require('./thaiTime');

const CONFIG_PATH = path.join(__dirname, '..', 'config', 'autoJobs.json');
const ADDRESS_PATTERN = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

function loadConfig() {
  let raw;
  try {
    raw = fs.readFileSync(CONFIG_PATH, 'utf8');
  } catch (err) {
    throw new Error(`Cannot read ${CONFIG_PATH} (copy config/autoJobs.example.json to config/autoJobs.json): ${err.message}`);
  }
  let config;
  try {
    config = JSON.parse(raw.replace(/^﻿/, ''));
  } catch (err) {
    throw new Error(`config/autoJobs.json is not valid JSON: ${err.message}`);
  }
  if (!config || typeof config !== 'object' || typeof config.jobs !== 'object' || config.jobs === null) {
    throw new Error('config/autoJobs.json must contain a "jobs" object');
  }
  if (!Array.isArray(config.allowedDomains) || !config.allowedDomains.length) {
    throw new Error('config/autoJobs.json must contain a non-empty "allowedDomains" list, e.g. ["@clljewelry.com"]');
  }
  return config;
}

const DEFAULT_PRICE_TIME = '08:00';

/**
 * The Thai hour whose Kitco price the scheduled run uses: jobs.<id>.priceTime, 'HH:00', default 08:00.
 * Throws a clear message when it is not a whole hour or when it is later than the send time (the price would not exist yet).
 */
function readPriceTime(jobConfig) {
  const priceTime = jobConfig && jobConfig.priceTime !== undefined ? String(jobConfig.priceTime) : DEFAULT_PRICE_TIME;
  if (parseWholeHour(priceTime) === null) throw new Error(`priceTime must be a whole hour like "10:00", got "${priceTime}"`);
  const sendTime = /^(\d{1,2}):(\d{2})$/.exec(String(jobConfig && jobConfig.time));
  if (sendTime && Number(sendTime[1]) * 60 + Number(sendTime[2]) < Number(priceTime.slice(0, 2)) * 60) {
    throw new Error(`priceTime ${priceTime} is later than the send time ${jobConfig.time}: set "time" to ${priceTime} or later`);
  }
  return priceTime;
}

// The block of jobs.<id> in the config, or undefined when the config cannot be read or has no such job (Preview / Run now panels)
function readJobConfig(id) {
  try {
    return loadConfig().jobs[id];
  } catch {
    return undefined;
  }
}

/** Empty recipient lists (a run that sends nothing) */
const noRecipients = () => ({ to: [], cc: [], bcc: [] });

/** Retry rules of a job: retryEveryMinutes (default 5), giveUpAfterMinutes (default 120). Used by the scheduler and the page. */
function retrySettings(jobCfg) {
  return {
    retryEvery: Number(jobCfg.retryEveryMinutes) > 0 ? Number(jobCfg.retryEveryMinutes) : 5,
    giveUpAfter: Number(jobCfg.giveUpAfterMinutes) > 0 ? Number(jobCfg.giveUpAfterMinutes) : 120,
  };
}

// Returns { to, cc, bcc } as clean lower-case address lists, or throws with a clear message.
function resolveRecipients({ to, cc, bcc }, allowedDomains) {
  const lists = {
    to: toAddressList(to).map((a) => a.toLowerCase()),
    cc: toAddressList(cc).map((a) => a.toLowerCase()),
    bcc: toAddressList(bcc).map((a) => a.toLowerCase()),
  };
  if (!lists.to.length) throw new Error('At least one "to" address is required');
  for (const [field, list] of Object.entries(lists)) {
    for (const address of list) {
      if (!ADDRESS_PATTERN.test(address)) throw new Error(`"${field}" has an invalid address: "${address}"`);
      if (!allowedDomains.some((domain) => address.endsWith(domain.toLowerCase()))) {
        throw new Error(`"${field}" address "${address}" is outside the allowed domains (${allowedDomains.join(', ')})`);
      }
    }
  }
  return lists;
}

/**
 * Who a run mails. The one rule for every job:
 *   test mail -> ONLY overrides.to (the test address); cc and bcc are always empty; the job's real lists are never used.
 *                Throws when there is no test address.
 *   real run  -> the job's to / cc / bcc, with any override field replacing the job's field.
 * @param {{ jobConfig?: object, overrides?: { to?: any, cc?: any, bcc?: any }, test?: boolean, allowedDomains: string[] }} args
 */
function recipientsFor({ jobConfig, overrides, test = false, allowedDomains }) {
  if (test) {
    const to = overrides && overrides.to;
    if (!toAddressList(to).length) {
      throw new Error('A test mail needs a test address: set it on the Auto Jobs page, or "testTo" in config/autoJobs.json, or pass --to=name@clljewelry.com (a test never goes to the real recipients)');
    }
    return resolveRecipients({ to }, allowedDomains);
  }
  return resolveRecipients({ ...(jobConfig || {}), ...(overrides || {}) }, allowedDomains);
}

/**
 * Overrides for a test mail. The test address, the first one found wins: the address given (a script's --to=), then the one set on the
 * Auto Jobs page (data/auto-jobs-test-to.json, jobs/testMailOptions.js), then the config's "testTo".
 * @param {object|null} config  the loaded config (may be null when it cannot be read)
 * @param {string} [to]  a script's --to=
 * @param {string} [testToPath]  the page setting's file (checks only; default data/auto-jobs-test-to.json)
 */
function testOverrides(config, to, testToPath) {
  if (to !== undefined && to !== null && to !== '') return { to };
  const { readTestAddress } = require('./testMailOptions'); // required here, not at the top: testMailOptions requires this file
  const page = readTestAddress(testToPath).address;
  return { to: page || (config && config.testTo) };
}

/**
 * The runs of one job per day ("slots"). `times` (["12:00", "18:00"]) wins over `time` ("08:00").
 * A job with `time` has one slot whose state key is the job id (state files written before rounds existed keep working).
 * A job with `times` has one slot per time, state key `<id>#<HHMM>`, so every round has its own status, retries and history.
 * Throws a clear message on a bad time or a repeated time.
 */
function jobSlots(id, jobCfg) {
  if (Array.isArray(jobCfg.times) && jobCfg.times.length) {
    const times = jobCfg.times.map((t) => { parseTime(t); return String(t); }).sort();
    if (new Set(times).size !== times.length) throw new Error('"times" must not repeat a time');
    return times.map((time, index) => ({ key: `${id}#${time.replace(':', '')}`, time, index, count: times.length, times, multi: true }));
  }
  parseTime(jobCfg.time);
  return [{ key: id, time: jobCfg.time, index: 0, count: 1, times: [jobCfg.time], multi: false }];
}

module.exports = { loadConfig, readJobConfig, noRecipients, retrySettings, resolveRecipients, recipientsFor, testOverrides, readPriceTime, jobSlots, CONFIG_PATH, ADDRESS_PATTERN };
