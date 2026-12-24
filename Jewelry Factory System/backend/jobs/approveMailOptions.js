/**
 * Excel file On/Off switch of the Approve Date mail (the "Order_Approve_<date>_<12|18>.xlsx" file with the BBC orders), set on the Auto Jobs page.
 *
 * The choice is saved in data/approve-date-options.json on THIS machine (gitignored, no database).
 * No file, an unreadable file or no saved choice = OFF (no file on the mail): the owner decided 2026-12-23 that the file is not used until someone turns it on.
 * The job reads it on every run, so a change works for the next mail without restarting the backend.
 * It changes only what goes on the mail: the Download Excel button and the ledger never read it.
 */
const path = require('path');
const { readJson, writeJsonAtomic } = require('./jsonFile');

const DEFAULT_OPTIONS_PATH = path.join(__dirname, '..', 'data', 'approve-date-options.json');

/** The choice in effect: { enabled, changedAt, changedBy }; enabled is false when nothing was saved. */
function readExcelSwitch(optionsPath = DEFAULT_OPTIONS_PATH) {
  const parsed = readJson(optionsPath); // no file yet or not valid JSON: null, so the file stays off
  if (parsed && typeof parsed.attachExcel === 'boolean') {
    return { enabled: parsed.attachExcel, changedAt: parsed.changedAt || null, changedBy: parsed.changedBy || null };
  }
  return { enabled: false, changedAt: null, changedBy: null };
}

function isExcelOn(optionsPath = DEFAULT_OPTIONS_PATH) {
  return readExcelSwitch(optionsPath).enabled;
}

/** Saves the choice (written to a temp file first, then renamed). Throws when the file cannot be written. */
function writeExcelSwitch(enabled, changedBy, optionsPath = DEFAULT_OPTIONS_PATH, now = new Date()) {
  const record = { attachExcel: Boolean(enabled), changedAt: now.toISOString(), changedBy: changedBy || null };
  writeJsonAtomic(optionsPath, record);
  return { enabled: record.attachExcel, changedAt: record.changedAt, changedBy: record.changedBy };
}

module.exports = { DEFAULT_OPTIONS_PATH, readExcelSwitch, isExcelOn, writeExcelSwitch };
