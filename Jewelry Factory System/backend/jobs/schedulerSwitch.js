/**
 * Scheduler On/Off switch for the Auto Jobs page.
 *
 * The choice is saved in data/auto-jobs-scheduler.json on THIS machine (gitignored, no database).
 * Effective value = the saved choice if there is one, otherwise the AUTO_JOBS_ENABLED default from .env.
 * The scheduler reads it on every tick, so a change works without restarting the backend.
 */
const fs = require('fs');
const path = require('path');

const DEFAULT_SWITCH_PATH = path.join(__dirname, '..', 'data', 'auto-jobs-scheduler.json');

function envDefault() {
  return process.env.AUTO_JOBS_ENABLED === 'true';
}

/** The saved choice ({ enabled, changedAt, changedBy }) or null when there is none (or the file is unreadable). */
function readSwitch(switchPath = DEFAULT_SWITCH_PATH) {
  try {
    const parsed = JSON.parse(fs.readFileSync(switchPath, 'utf8'));
    if (parsed && typeof parsed.enabled === 'boolean') {
      return { enabled: parsed.enabled, changedAt: parsed.changedAt || null, changedBy: parsed.changedBy || null };
    }
  } catch {
    // no file yet or not valid JSON: fall back to the .env default
  }
  return null;
}

/** Saved choice if present, else the .env default. */
function isSchedulerEnabled(switchPath = DEFAULT_SWITCH_PATH, defaultEnabled = envDefault()) {
  const saved = readSwitch(switchPath);
  return saved ? saved.enabled : defaultEnabled;
}

/** Saves the choice (written to a temp file first, then renamed). Throws when the file cannot be written. */
function writeSwitch(enabled, changedBy, switchPath = DEFAULT_SWITCH_PATH, now = new Date()) {
  const record = { enabled: Boolean(enabled), changedAt: now.toISOString(), changedBy: changedBy || null };
  fs.mkdirSync(path.dirname(switchPath), { recursive: true });
  const tmp = `${switchPath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(record, null, 2), 'utf8');
  fs.renameSync(tmp, switchPath);
  return record;
}

module.exports = { DEFAULT_SWITCH_PATH, readSwitch, isSchedulerEnabled, writeSwitch };
