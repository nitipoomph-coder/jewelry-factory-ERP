/**
 * Auto Jobs configuration loader.
 *
 * File: backend/config/autoJobs.json (real recipients, not in git) - copy from autoJobs.example.json.
 * Data boundary: no database access. Only company addresses (allowedDomains) are accepted.
 */
const fs = require('fs');
const path = require('path');
const { toAddressList } = require('../services/mailService');
const { parseWholeHour } = require('../services/silverPriceService');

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

module.exports = { loadConfig, resolveRecipients, readPriceTime, CONFIG_PATH };
