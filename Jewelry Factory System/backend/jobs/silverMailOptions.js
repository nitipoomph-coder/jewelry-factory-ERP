/**
 * Baht table On/Off switch of the silver rate mail (the THB per kilo table under the big price), set on the Auto Jobs page.
 *
 * The choice is saved in data/silver-mail-options.json on THIS machine (gitignored, no database).
 * No file, an unreadable file or no saved choice = ON (the table is in the mail), so a file problem never takes the table away.
 * The job reads it on every run, so a change works for the next mail without restarting the backend.
 * It changes only the mail: the database save (Curr_Usd) never reads it.
 */
const path = require('path');
const { readJson, writeJsonAtomic } = require('./jsonFile');

const DEFAULT_OPTIONS_PATH = path.join(__dirname, '..', 'data', 'silver-mail-options.json');

/** The choice in effect: { enabled, changedAt, changedBy }; enabled is true when nothing was saved. */
function readBahtTableSwitch(optionsPath = DEFAULT_OPTIONS_PATH) {
  const parsed = readJson(optionsPath); // no file yet or not valid JSON: null, so the table stays on
  if (parsed && typeof parsed.bahtTable === 'boolean') {
    return { enabled: parsed.bahtTable, changedAt: parsed.changedAt || null, changedBy: parsed.changedBy || null };
  }
  return { enabled: true, changedAt: null, changedBy: null };
}

function isBahtTableOn(optionsPath = DEFAULT_OPTIONS_PATH) {
  return readBahtTableSwitch(optionsPath).enabled;
}

/** Saves the choice (written to a temp file first, then renamed). Throws when the file cannot be written. */
function writeBahtTableSwitch(enabled, changedBy, optionsPath = DEFAULT_OPTIONS_PATH, now = new Date()) {
  const record = { bahtTable: Boolean(enabled), changedAt: now.toISOString(), changedBy: changedBy || null };
  writeJsonAtomic(optionsPath, record);
  return { enabled: record.bahtTable, changedAt: record.changedAt, changedBy: record.changedBy };
}

module.exports = { DEFAULT_OPTIONS_PATH, readBahtTableSwitch, isBahtTableOn, writeBahtTableSwitch };
