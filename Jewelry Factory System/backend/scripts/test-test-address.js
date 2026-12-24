/**
 * Checks of the test address set on the Auto Jobs page (jobs/testMailOptions.js) and of which address a test mail uses
 * (testOverrides and recipientsFor in jobs/jobConfig.js): a script's --to= first, then the page setting, then the config's "testTo".
 * Works in a temporary folder, never the real data file. Pure checks: no mail, no database.
 *
 *   node scripts/test-test-address.js     exits with 1 on the first failed check
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { readTestAddress, cleanTestAddress, writeTestAddress } = require('../jobs/testMailOptions');
const { testOverrides, recipientsFor } = require('../jobs/jobConfig');

const DOMAINS = ['@clljewelry.com'];
const CONFIG = { testTo: 'config@clljewelry.com', allowedDomains: DOMAINS, jobs: {} };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'test-address-'));
const file = path.join(dir, 'auto-jobs-test-to.json');

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`ok   ${name}`);
}
const refused = (fn, part) => {
  let error = null;
  try { fn(); } catch (err) { error = err; }
  assert.ok(error, 'expected a refusal');
  assert.strictEqual(error.badAddress, true, `expected badAddress, got: ${error.message}`);
  if (part) assert.ok(error.message.includes(part), `message "${error.message}" should mention "${part}"`);
};

try {
  check('no saved address: a test uses the config testTo', () => {
    assert.deepStrictEqual(readTestAddress(file), { address: null, changedAt: null, changedBy: null });
    assert.strictEqual(testOverrides(CONFIG, undefined, file).to, 'config@clljewelry.com');
  });

  check('the address saved on the page wins over the config testTo (trimmed, lower case, who and when kept)', () => {
    const saved = writeTestAddress('  Me@CLLJewelry.com ', 'tester', DOMAINS, file, new Date('2026-12-24T04:40:00Z'));
    assert.deepStrictEqual(saved, { address: 'me@clljewelry.com', changedAt: '2026-12-24T04:40:00.000Z', changedBy: 'tester' });
    assert.deepStrictEqual(readTestAddress(file), saved);
    assert.strictEqual(testOverrides(CONFIG, undefined, file).to, 'me@clljewelry.com');
    assert.strictEqual(testOverrides(CONFIG, '', file).to, 'me@clljewelry.com');
  });

  check('a script --to= wins over both', () => {
    assert.strictEqual(testOverrides(CONFIG, 'script@clljewelry.com', file).to, 'script@clljewelry.com');
  });

  check('a test mail goes to that one address only: cc and bcc empty, never the job lists', () => {
    const job = { to: 'real@clljewelry.com', cc: 'boss@clljewelry.com', bcc: 'hidden@clljewelry.com' };
    const lists = recipientsFor({ jobConfig: job, overrides: testOverrides(CONFIG, undefined, file), test: true, allowedDomains: DOMAINS });
    assert.deepStrictEqual(lists, { to: ['me@clljewelry.com'], cc: [], bcc: [] });
  });

  check('a list, a semicolon, a space, an outside domain and a bad address are refused, and the saved address stays', () => {
    refused(() => writeTestAddress('a@clljewelry.com,b@clljewelry.com', 'x', DOMAINS, file), 'One address only');
    refused(() => writeTestAddress('a@clljewelry.com;b@clljewelry.com', 'x', DOMAINS, file), 'One address only');
    refused(() => writeTestAddress('a b@clljewelry.com', 'x', DOMAINS, file), 'One address only');
    refused(() => writeTestAddress('someone@gmail.com', 'x', DOMAINS, file), 'outside the allowed domains');
    refused(() => writeTestAddress('not-an-address', 'x', DOMAINS, file), 'not a valid mail address');
    refused(() => writeTestAddress(42, 'x', DOMAINS, file), 'must be text');
    assert.strictEqual(readTestAddress(file).address, 'me@clljewelry.com');
  });

  check('no allowedDomains: the save is refused as a config problem, not taken as a good address', () => {
    assert.throws(() => cleanTestAddress('me@clljewelry.com', []), (err) => err.badAddress !== true && /allowedDomains/.test(err.message));
  });

  check('an empty address clears the page setting: the config testTo is used again (who cleared it is kept)', () => {
    const cleared = writeTestAddress('  ', 'tester2', DOMAINS, file);
    assert.strictEqual(cleared.address, null);
    assert.strictEqual(readTestAddress(file).changedBy, 'tester2');
    assert.strictEqual(testOverrides(CONFIG, undefined, file).to, 'config@clljewelry.com');
  });

  check('a damaged file or a bad saved value counts as none (the config testTo is used)', () => {
    fs.writeFileSync(file, '{ not json', 'utf8');
    assert.strictEqual(readTestAddress(file).address, null);
    assert.strictEqual(testOverrides(CONFIG, undefined, file).to, 'config@clljewelry.com');
    fs.writeFileSync(file, JSON.stringify({ address: 'a@clljewelry.com,b@clljewelry.com' }), 'utf8');
    assert.strictEqual(readTestAddress(file).address, null);
    fs.writeFileSync(file, JSON.stringify({ address: ['me@clljewelry.com'] }), 'utf8');
    assert.strictEqual(readTestAddress(file).address, null);
  });

  check('no address anywhere: the test is refused with a message that names the Auto Jobs page', () => {
    fs.rmSync(file, { force: true });
    const overrides = testOverrides({ allowedDomains: DOMAINS, jobs: {} }, undefined, file);
    assert.ok(!overrides.to);
    assert.throws(() => recipientsFor({ jobConfig: { to: 'real@clljewelry.com' }, overrides, test: true, allowedDomains: DOMAINS }), /Auto Jobs page/);
    assert.strictEqual(testOverrides(null, undefined, file).to, null);
  });

  console.log(`\n${passed} checks passed`);
} catch (err) {
  console.error(`FAIL ${err.message}`);
  process.exitCode = 1;
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
