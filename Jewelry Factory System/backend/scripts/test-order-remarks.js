/**
 * Checks of saving the remarks of an order line (POST /api/orders/remarks in routes/poTracker.js): only the fields in the request are
 * written, so a page that was opened earlier never puts its old text back over a newer remark of another department.
 * The database and the audit log are replaced by fakes before the route is loaded: the real ones are never read or written.
 *
 *   node scripts/test-order-remarks.js     exits with 1 on the first failed check
 */
const assert = require('assert');

const COLUMN_OF = {
  RecRemark: 'Recvmark', EnaRemark: 'Enamark', CryRemark: 'Crysmark', AsmRemark: 'Assemmark',
  ShfRemark: 'Shelfmark', PkRemark: 'Packmark', ProdRemark: 'Prodmark',
};

let row = {}; // the one order line of the fake database
let updates = []; // the columns each UPDATE wrote
let audit = []; // the events of the fake audit log

function fakeRequest() {
  const params = {};
  return {
    input(name, _type, value) { params[name] = value; return this; },
    async query(text) {
      if (/^\s*SELECT\b/.test(text)) return { recordset: [{ ...row }] };
      const set = /^\s*UPDATE OrdDT\s+SET ([\s\S]+?)\s+WHERE OrdNo = @ordNo AND OrdLineNo = @lineNo\s*$/.exec(text);
      assert.ok(set, `unexpected statement: ${text}`);
      updates.push(set[1].split(',').map((part) => {
        const [, column, name] = /^\s*(\w+) = @(\w+)\s*$/.exec(part);
        assert.ok(name in params, `@${name} has no value`);
        row[column] = params[name];
        return column;
      }));
      return { rowsAffected: [1] };
    },
  };
}

const replace = (file, exports) => {
  const id = require.resolve(file);
  require.cache[id] = { id, filename: id, loaded: true, exports };
};
replace('../db', { getPool: async () => ({ request: fakeRequest }), sql: { NVarChar: 'NVarChar' } });
replace('../services/auditService', { logEvent: (event) => audit.push(event) });

const router = require('../routes/poTracker');
const save = router.stack.find((layer) => layer.route && layer.route.path === '/remarks').route.stack[0].handle;

/** Calls the save with a made-up order line and returns the answer. */
async function post(body) {
  const answer = { code: 200, body: null };
  const res = { status(code) { answer.code = code; return this; }, json(data) { answer.body = data; } };
  await save({ body: { OrdNo: 'TEST000001', LineNo: 1, ...body }, headers: {}, ip: '127.0.0.1', user: { username: 'tester' } }, res);
  return answer;
}

const saved = { code: 200, body: { ok: true } };
let passed = 0;
async function check(name, fn) {
  row = Object.fromEntries(Object.values(COLUMN_OF).map((column) => [column, '']));
  updates = [];
  audit = [];
  await fn();
  passed += 1;
  console.log(`ok   ${name}`);
}

(async () => {
  await check('a save from an older page keeps the newer remark of another department', async () => {
    row.Packmark = 'waiting for boxes'; // typed after the page was opened
    assert.deepStrictEqual(await post({ RecRemark: 'arrived' }), saved);
    assert.strictEqual(row.Recvmark, 'arrived');
    assert.strictEqual(row.Packmark, 'waiting for boxes');
    assert.deepStrictEqual(updates, [['Recvmark']]);
  });

  await check('the audit log names the saved field only, with the text before and after', async () => {
    row.Recvmark = 'late';
    row.Packmark = 'waiting for boxes';
    await post({ RecRemark: 'arrived' });
    assert.strictEqual(audit.length, 1);
    assert.deepStrictEqual(audit[0].details, { ordNo: 'TEST000001', lineNo: 1, diff: { RecRemark: { old: 'late', new: 'arrived' } } });
  });

  await check('an empty text clears that remark and no other', async () => {
    row.Recvmark = 'late';
    row.Packmark = 'waiting for boxes';
    assert.deepStrictEqual(await post({ RecRemark: '' }), saved);
    assert.strictEqual(row.Recvmark, '');
    assert.strictEqual(row.Packmark, 'waiting for boxes');
  });

  await check('every field goes to its own column', async () => {
    for (const [field, column] of Object.entries(COLUMN_OF)) {
      updates = [];
      await post({ [field]: `text of ${field}` });
      assert.deepStrictEqual(updates, [[column]]);
      assert.strictEqual(row[column], `text of ${field}`);
    }
  });

  await check('all 7 fields in one request are all written (a browser tab from before this rule)', async () => {
    assert.deepStrictEqual(await post(Object.fromEntries(Object.keys(COLUMN_OF).map((field) => [field, field]))), saved);
    for (const [field, column] of Object.entries(COLUMN_OF)) assert.strictEqual(row[column], field);
    assert.strictEqual(updates.length, 1);
  });

  await check('a name that is not one of the 7 remarks is ignored', async () => {
    await post({ RecRemark: 'arrived', OrdRemark: 'x', Packmark: 'x', 'Recvmark = 1; --': 'x' });
    assert.deepStrictEqual(updates, [['Recvmark']]);
  });

  await check('no remark, or no order line: refused, and nothing is written', async () => {
    for (const body of [{}, { RecRemark: null }, { OrdRemark: 'x' }, { LineNo: undefined, RecRemark: 'x' }, { OrdNo: '', RecRemark: 'x' }]) {
      const answer = await post(body);
      assert.strictEqual(answer.code, 400);
      assert.strictEqual(answer.body.ok, false);
    }
    assert.deepStrictEqual(updates, []);
    assert.deepStrictEqual(audit, []);
  });

  console.log(`\n${passed} checks passed`);
})().catch((err) => {
  console.error(`FAIL ${err.message}`);
  process.exitCode = 1;
});
