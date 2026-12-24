/**
 * Checks of the baht table in the silver rate mail (jobs/silverRateJob.js: bahtPerKilo, bahtTable, readBahtRate, mailBahtRate, buildEmail)
 * and its On/Off switch (jobs/silverMailOptions.js, in a temporary folder, never the real data file).
 * Pure checks: no Kitco, no bank API call, no database, no mail.
 *
 *   node scripts/test-silver-baht-table.js     exits with 1 on the first failed check
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { buildEmail, bahtPerKilo, bahtTable, readBahtRate, mailBahtRate } = require('../jobs/silverRateJob');
const { readBahtTableSwitch, isBahtTableOn, writeBahtTableSwitch } = require('../jobs/silverMailOptions');
const { RATE_LABEL } = require('../services/bankRateService');
const { SILVER } = require('../jobs/mailTheme');

const PRICE = { dateThai: '2026-12-23', timeThai: '08:03', open: 41.47, change: -0.39, changePercent: -0.93 };
const BANK = { rate: 34.18, bankUpdatedAt: '22/12/2026 15:55 (update 2)' };
// A right-column chart makes the card wide (left column 342px, table 344px); no chart = one column (480px, table 482px)
const CHART = { cid: 'silver-month@cll', file: 'silver-month.png', title: 'Dec 2026 Silver', column: 'right', width: 600, png: Buffer.from('x'), first: 41.5, last: 41.9, lastDay: '2026-12-22' };

let passed = 0;
async function check(name, fn) {
  await fn();
  passed += 1;
  console.log(`ok   ${name}`);
}

// The baht table inside a mail: the table that holds its first label (it has no table inside it)
function bahtTableOf(html) {
  const label = html.indexOf('Silver Spot Price (USD/Oz)');
  return html.slice(html.lastIndexOf('<table', label), html.indexOf('</table>', label) + '</table>'.length);
}
const count = (text, part) => text.split(part).length - 1;

/** Takes both rate keys out of the environment (no rate source at all); returns a function that puts them back */
function withoutRateKeys() {
  const saved = { BBL_API_KEY: process.env.BBL_API_KEY, ALLRATES_API_KEY: process.env.ALLRATES_API_KEY };
  delete process.env.BBL_API_KEY;
  delete process.env.ALLRATES_API_KEY;
  return () => { for (const [k, v] of Object.entries(saved)) if (v !== undefined) process.env[k] = v; };
}
const NO_KEY_NOTE = /^ \| baht table left out: Bangkok Bank API: BBL_API_KEY is not set in \.env; AllRatesToday: ALLRATES_API_KEY is not set/;
// WCAG contrast ratio of two #rrggbb colours
function luminance(hex) {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

async function main() {
  await check("the reader's example: 41.47 USD/Oz at 34.18 THB/USD = 45,577 THB/KG", () => {
    assert.strictEqual(bahtPerKilo(4147, 3418), 45577);
  });

  await check('it divides by 31.1 like the reader, not by the exact troy ounce (that would print 45,572)', () => {
    assert.strictEqual(Math.round(41.47 / 31.1034768 * 34.18 * 1000), 45572);
    assert.notStrictEqual(bahtPerKilo(4147, 3418), 45572);
  });

  await check('the numbers of 2026-12-23: 41.52 at 33.95 = 45,325', () => {
    assert.strictEqual(bahtPerKilo(4152, 3395), 45325);
  });

  await check('the result is worked out from the PRINTED price (41.408 prints 41.41), so a calculator on the mail matches', () => {
    const fromPrinted = Math.round(Number('41.41') / 31.1 * Number('34.18') * 1000);
    const fromRaw = Math.round(41.408 / 31.1 * 34.18 * 1000);
    assert.notStrictEqual(fromPrinted, fromRaw, 'this price must tell the two ways apart');
    const table = bahtTable({ open: 41.408 }, BANK);
    assert.strictEqual(table.rows[0][1], '41.41');
    assert.strictEqual(table.rows[2][1], fromPrinted.toLocaleString('en-US'));
  });

  await check('rows and labels are the ones the reader asked for', () => {
    assert.deepStrictEqual(bahtTable(PRICE, BANK).rows, [
      ['Silver Spot Price (USD/Oz)', '41.47'],
      ['Exchange Rate (THB/USD)', '34.18'],
      ['Silver Price (THB/KG)', '45,577'],
    ]);
  });

  await check('the source line names the bank and the bank stamp without "(update n)"; no stamp = no comma', () => {
    assert.strictEqual(bahtTable(PRICE, BANK).note, `Exchange rate: ${RATE_LABEL}, 22/12/2026 15:55`);
    assert.strictEqual(bahtTable(PRICE, { rate: 34.18 }).note, `Exchange rate: ${RATE_LABEL}`);
    assert.strictEqual(bahtTable(PRICE, { rate: 34.18, bankUpdatedAt: 'unknown time' }).note, `Exchange rate: ${RATE_LABEL}`);
  });

  const withBank = buildEmail(PRICE, { bank: BANK });
  const without = buildEmail(PRICE);

  await check('the mail shows the three rows, the whole-baht result and the source line', () => {
    for (const part of ['Silver Spot Price (USD/Oz)', 'Exchange Rate (THB/USD)', 'Silver Price (THB/KG)', '>45,577<', '>34.18<', `${RATE_LABEL}, 22/12/2026 15:55`]) {
      assert(withBank.html.includes(part), `html is missing ${part}`);
    }
    assert(withBank.text.includes('Silver Price (THB/KG): 45,577'), 'text version');
    assert(withBank.text.includes(`Exchange rate: ${RATE_LABEL}, 22/12/2026 15:55`), 'text version source line');
  });

  await check('the table sits under the date headline and above the card', () => {
    const at = (needle) => withBank.html.indexOf(needle);
    assert(at('23/12/2026 08:03 AM') >= 0 && at('23/12/2026 08:03 AM') < at('Silver Spot Price (USD/Oz)'));
    assert(at('Silver Price (THB/KG)') < at('Live Silver Price'));
    assert(withBank.text.indexOf('Silver Spot Price') < withBank.text.indexOf('Live Silver Price'));
  });

  await check('the subject and the price are the same with or without the table', () => {
    assert.strictEqual(withBank.subject, without.subject);
    assert(withBank.subject.endsWith('- 41.47 USD/Oz'), withBank.subject);
  });

  await check('no rate: no table at all, the card is still there', () => {
    assert.strictEqual(bahtTable(PRICE, null), null);
    assert.strictEqual(buildEmail(PRICE, { bank: null }).html, without.html);
    for (const part of ['THB/KG', 'Exchange Rate', 'THB/USD']) {
      assert(!without.html.includes(part) && !without.text.includes(part), `${part} must not appear`);
    }
    assert(without.html.includes('Live Silver Price') && without.html.includes('Ounce'));
  });

  const wide = buildEmail(PRICE, { bank: BANK, charts: [CHART] });
  const layouts = [['two-column card', wide.html], ['one-column card', withBank.html]];

  await check("the table is the size of the reader's: 395px wide, 274px label column, 121px number column, in both card layouts", () => {
    for (const [name, html] of layouts) {
      const table = bahtTableOf(html);
      assert(table.includes('<table role="presentation" width="395"'), `${name}: table width`);
      assert.strictEqual(count(table, '<td width="274"'), 3, `${name}: label cells`);
      assert.strictEqual(count(table, '<td width="121" align="center"'), 3, `${name}: number cells`);
    }
  });

  await check('the grid is a black 1px line round every cell, one line between cells, square corners, no faint card colour', () => {
    for (const [name, html] of layouts) {
      const table = bahtTableOf(html);
      assert.strictEqual(count(table, `border:1px solid ${SILVER.GRID};`), 6, `${name}: three rows of two cells`);
      assert(table.includes('border-collapse:collapse'), `${name}: collapsed borders (one line, not two)`);
      assert(!table.includes('border-radius'), `${name}: square corners like the reader's table`);
      assert(!table.includes(SILVER.RULE) && !table.includes(SILVER.CARD_BORDER), `${name}: the faint colours of the card must not be in the table`);
    }
  });

  await check('the grid colour can be seen on white: at least 3:1', () => {
    const ratio = contrast(SILVER.GRID, SILVER.PAGE_BG);
    assert(ratio >= 3, `contrast is only ${ratio.toFixed(2)}`);
  });

  await check('every row looks the same, like the reader\'s: bold, one size, numbers centred (no bigger result row)', () => {
    const table = bahtTableOf(withBank.html);
    assert.deepStrictEqual([...new Set([...table.matchAll(/font-size:([\d.]+\w+)/g)].map((m) => m[1]))], ['16pt']);
    assert.strictEqual(count(table, 'font-weight:bold'), 6);
    assert.strictEqual(count(table, 'text-align:center'), 3);
    assert(table.includes(SILVER.GRID_FONT), 'the font of the reader\'s table');
  });

  await check('the rate source is a small line under the table, outside the grid, above the card', () => {
    const note = `Exchange rate: ${RATE_LABEL}, 22/12/2026 15:55`;
    assert(!bahtTableOf(withBank.html).includes('Exchange rate:'), 'not inside the grid');
    const at = (needle) => withBank.html.indexOf(needle);
    const tableEnd = withBank.html.indexOf('</table>', at('Silver Price (THB/KG)'));
    assert(tableEnd < at(note) && at(note) < at('Live Silver Price'), 'order: table, source line, card');
  });

  await check('text from the bank stamp is escaped in the html', () => {
    const hostile = buildEmail(PRICE, { bank: { rate: 34.18, bankUpdatedAt: '<img src=x onerror=1> & "q"' } });
    assert(!hostile.html.includes('<img src=x'));
    assert(hostile.html.includes('&lt;img src=x onerror=1&gt; &amp; &quot;q&quot;'));
  });

  await check('rate problem (no key for either source): bank is null, the note says why, nothing is thrown', async () => {
    const restore = withoutRateKeys();
    const warn = console.warn;
    console.warn = () => {};
    try {
      const result = await readBahtRate();
      assert.strictEqual(result.bank, null);
      assert(NO_KEY_NOTE.test(result.note), result.note);
    } finally {
      console.warn = warn;
      restore();
    }
  });

  // ---- the On/Off switch on the Auto Jobs page (a temporary file, never data/silver-mail-options.json) ----
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'silver-switch-'));
  const file = path.join(dir, 'silver-mail-options.json');
  try {
    await check('switch: no file = the table is on (a missing or broken file never takes the table away)', () => {
      assert.deepStrictEqual(readBahtTableSwitch(file), { enabled: true, changedAt: null, changedBy: null });
      fs.writeFileSync(file, '{ not json');
      assert.strictEqual(isBahtTableOn(file), true);
      fs.writeFileSync(file, JSON.stringify({ bahtTable: 'no' }));
      assert.strictEqual(isBahtTableOn(file), true, 'only a real true / false counts');
    });

    await check('switch: off is saved and read back with who and when, on again works', () => {
      const now = new Date('2026-12-23T10:30:00Z');
      assert.deepStrictEqual(writeBahtTableSwitch(false, 'admin1', file, now), { enabled: false, changedAt: now.toISOString(), changedBy: 'admin1' });
      assert.deepStrictEqual(readBahtTableSwitch(file), { enabled: false, changedAt: now.toISOString(), changedBy: 'admin1' });
      assert.strictEqual(isBahtTableOn(file), false);
      writeBahtTableSwitch(true, 'admin1', file, now);
      assert.strictEqual(isBahtTableOn(file), true);
      assert(!fs.existsSync(`${file}.tmp`), 'no temporary file left behind');
    });

    await check('switch off: no rate is read, no table, and the run message says "off" (not "left out")', async () => {
      const restore = withoutRateKeys(); // if the rate were read, the note would say "left out: ... not set"
      try {
        const off = await mailBahtRate(() => false);
        assert.deepStrictEqual(off, { bank: null, note: ' | baht table off' });
        assert.strictEqual(buildEmail(PRICE, { bank: off.bank }).html, without.html);
      } finally {
        restore();
      }
    });

    await check('switch on: the rate is read as before (here no key, so "left out" with the reason)', async () => {
      const restore = withoutRateKeys();
      const warn = console.warn;
      console.warn = () => {};
      try {
        const on = await mailBahtRate(() => true);
        assert.strictEqual(on.bank, null);
        assert(NO_KEY_NOTE.test(on.note), on.note);
      } finally {
        console.warn = warn;
        restore();
      }
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  console.log(`\n${passed} checks passed`);
}

main().catch((err) => {
  console.error(`FAIL ${err.message}`);
  process.exitCode = 1;
});
