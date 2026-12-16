/**
 * Auto Jobs configuration loader.
 *
 * File: backend/config/autoJobs.json (real recipients, not in git) - copy from autoJobs.example.json.
 * Data boundary: no database access. Only company addresses (allowedDomains) are accepted.
 */
const fs = require('fs');
const path = require('path');
const { toAddressList } = require('../services/mailService');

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

module.exports = { loadConfig, resolveRecipients, CONFIG_PATH };
