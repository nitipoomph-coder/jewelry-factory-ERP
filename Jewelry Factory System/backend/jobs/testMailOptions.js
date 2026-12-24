/**
 * The test address of the Auto Jobs, set on the Auto Jobs page: every test mail (the Send test buttons, the test scripts) goes ONLY to it.
 *
 * Saved in data/auto-jobs-test-to.json on THIS machine (gitignored, no database): { address, changedAt, changedBy }.
 * Exactly one company address (no list, no comma or semicolon), so a test can never reach a group of readers.
 * Which address a test uses (testOverrides in jobs/jobConfig.js): a script's --to= first, then this one, then "testTo" in config/autoJobs.json.
 * No file, an unreadable file or a bad value = none saved (the config's "testTo" is used). Read on every test, so a change works without a restart.
 */
const path = require('path');
const { readJson, writeJsonAtomic } = require('./jsonFile');
const { ADDRESS_PATTERN } = require('./jobConfig');

const DEFAULT_TEST_TO_PATH = path.join(__dirname, '..', 'data', 'auto-jobs-test-to.json');

// One address only: a comma, a semicolon or a space would make a list
const ONE_ADDRESS = (text) => !/[,;\s]/.test(text) && ADDRESS_PATTERN.test(text);

/** The saved test address: { address, changedAt, changedBy }; address is null when none (or a bad one) was saved. */
function readTestAddress(testToPath = DEFAULT_TEST_TO_PATH) {
  const parsed = readJson(testToPath); // no file yet or not valid JSON: null
  const address = parsed && typeof parsed.address === 'string' ? parsed.address.trim().toLowerCase() : '';
  if (address && ONE_ADDRESS(address)) {
    return { address, changedAt: parsed.changedAt || null, changedBy: parsed.changedBy || null };
  }
  return { address: null, changedAt: parsed && parsed.changedAt ? parsed.changedAt : null, changedBy: parsed && parsed.changedBy ? parsed.changedBy : null };
}

/**
 * The address as it will be saved (trimmed, lower case), or throws an Error with badAddress = true and a message for the page.
 * An empty value is allowed: it clears the page setting (the config's "testTo" is used again).
 */
function cleanTestAddress(address, allowedDomains) {
  const bad = (message) => Object.assign(new Error(message), { badAddress: true });
  if (address === null || address === undefined) return null;
  if (typeof address !== 'string') throw bad('The test address must be text');
  const text = address.trim().toLowerCase();
  if (!text) return null;
  if (/[,;]/.test(text) || /\s/.test(text)) throw bad('One address only: no comma, semicolon or space');
  if (!ADDRESS_PATTERN.test(text)) throw bad(`"${text}" is not a valid mail address`);
  const domains = Array.isArray(allowedDomains) ? allowedDomains : [];
  if (!domains.length) throw new Error('allowedDomains is missing in config/autoJobs.json');
  if (!domains.some((domain) => text.endsWith(String(domain).toLowerCase()))) {
    throw bad(`"${text}" is outside the allowed domains (${domains.join(', ')}): a test goes to a company address only`);
  }
  return text;
}

/** Saves the test address (written to a temp file first, then renamed); empty = clear. Throws on a bad address or when the file cannot be written. */
function writeTestAddress(address, changedBy, allowedDomains, testToPath = DEFAULT_TEST_TO_PATH, now = new Date()) {
  const record = { address: cleanTestAddress(address, allowedDomains), changedAt: now.toISOString(), changedBy: changedBy || null };
  writeJsonAtomic(testToPath, record);
  return { address: record.address, changedAt: record.changedAt, changedBy: record.changedBy };
}

module.exports = { DEFAULT_TEST_TO_PATH, readTestAddress, cleanTestAddress, writeTestAddress };
