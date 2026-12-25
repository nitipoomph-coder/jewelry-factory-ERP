/**
 * Check: every Auto Jobs mail colour is written in jobs/mailTheme.js only (no hex colour in a job file or in the chart image).
 *
 *   node scripts/test-mail-colours.js     exits with 1 and lists the lines when a colour is hard-coded elsewhere
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const THEME = path.join('jobs', 'mailTheme.js');
const HEX = /#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?\b/;

const files = [
  ...fs.readdirSync(path.join(ROOT, 'jobs')).filter((f) => f.endsWith('.js')).map((f) => path.join('jobs', f)),
  path.join('services', 'chartImage.js'),
  path.join('services', 'exchangeRateChart.js'),
].filter((f) => f !== THEME);

const found = [];
for (const file of files) {
  fs.readFileSync(path.join(ROOT, file), 'utf8').split(/\r?\n/).forEach((line, i) => {
    if (HEX.test(line)) found.push(`${file}:${i + 1}: ${line.trim()}`);
  });
}

if (found.length) {
  console.error(`FAIL ${found.length} hard-coded colour(s), move them to ${THEME}:`);
  for (const f of found) console.error(`  ${f}`);
  process.exitCode = 1;
} else {
  console.log(`ok   no hard-coded colour in ${files.length} file(s); all mail colours are in ${THEME}`);
}
