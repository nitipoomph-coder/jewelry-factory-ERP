/**
 * Small JSON files of the Auto Jobs (state, scheduler switch, approve ledger, old pending sent list), all under data/ on this machine.
 */
const fs = require('fs');
const path = require('path');

/** The parsed file, or `fallback` when it is missing or not valid JSON. */
function readJson(filePath, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

/** Writes the file through a temporary file and a rename, so a crash never leaves half a file. Throws when it cannot write. */
function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

module.exports = { readJson, writeJsonAtomic };
