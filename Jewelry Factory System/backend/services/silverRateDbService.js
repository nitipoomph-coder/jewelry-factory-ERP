/**
 * Silver rate -> database row (Auto Jobs, job 1).
 *
 * Writes the same row the staff key in the legacy VB.NET form (Frm_InfoUpCurrMat) every morning:
 *   1. INSERT one row into CostDB.dbo.Info_UpMatCurr
 *        InfoId = yyMMdd, Londonfix = Kitco price at the job's priceTime (08:00 Thai by default), SilverRate = Londonfix + offset rounded UP to a 0.50 step,
 *        Mat_SilverPrc = Cost of the Mat_CllRange row whose RangePrice equals SilverRate,
 *        Curr_Usd = Bangkok Bank Buying TT from the bank-rate API when dbWrite.ttFromBankApi is true and the API answers with a sane value,
 *                   otherwise carried forward from the latest row that has one, Modify_User = configured user, Modify_Datetime = server time.
 *   2. UPDATE CostDB.dbo.Mat_CllRange like the legacy form: every row Fixprc=0 / Londonfix='', then the SilverRate row Fixprc=1 / Londonfix=<price>.
 *   Both steps run in ONE transaction (all or nothing).
 *
 * Data boundary: this is a controlled exception to the read-only database rule (see CLAUDE.md). It writes ONLY when
 *   - the job config has dbWrite.enabled = true, and
 *   - the DB_HOST of this backend is listed in dbWrite.allowedHosts (ITSP test server),
 *   - the call is a real run: the 08:00 scheduler or an admin's manual button (never a test mail or dry-run).
 * It never adds rows to Mat_CllRange (the legacy form does that when the form opens), never touches any other table,
 * and skips the whole save when the day already has a row, the SilverRate row is missing, or no Curr_Usd can be found.
 */
const { getPool, sql } = require('../db');
const { getBblTtBuying, jumpProblem } = require('./bankRateService');

const STEP_CENTS = 50; // SilverRate moves in 0.50 steps
const DEFAULT_OFFSET = 0.42; // fitted to 2026 history (about 92% of rows); the real rule is a human choice
const DEFAULT_USER = 'B1002';

// yyMMdd from a Thai calendar date 'YYYY-MM-DD'
function infoIdOf(dateThai) {
  const [y, m, d] = dateThai.split('-');
  return `${y.slice(2)}${m}${d}`;
}

const cents = (value) => Math.round(value * 100);
const fixed = (value) => (Math.round(value * 100) / 100).toFixed(2);

// Whole-cent arithmetic so 41.08 + 0.42 lands exactly on 41.50 (no float drift)
function roundSilverRate(londonFix, offset) {
  const total = cents(londonFix) + cents(offset);
  return ((Math.ceil(total / STEP_CENTS) * STEP_CENTS) / 100).toFixed(2);
}

// Reads and checks the optional "dbWrite" block of the job config
function readDbWriteConfig(jobConfig) {
  const raw = (jobConfig && jobConfig.dbWrite) || {};
  const offset = raw.offsetAboveFix === undefined ? DEFAULT_OFFSET : Number(raw.offsetAboveFix);
  if (!Number.isFinite(offset) || offset < 0 || offset > 1.5) throw new Error('dbWrite.offsetAboveFix must be a number between 0 and 1.5');
  const allowedHosts = Array.isArray(raw.allowedHosts) ? raw.allowedHosts.map((h) => String(h).trim().toLowerCase()).filter(Boolean) : [];
  const modifyUser = String(raw.modifyUser || DEFAULT_USER).trim();
  if (!modifyUser || modifyUser.length > 20) throw new Error('dbWrite.modifyUser must be 1-20 characters');
  return { enabled: raw.enabled === true, allowedHosts, offset, modifyUser, ttFromBankApi: raw.ttFromBankApi === true };
}

// Throws unless this backend is connected to a host that is explicitly allowed for writing
function assertWriteAllowed(cfg) {
  if (!cfg.enabled) throw new Error('dbWrite.enabled is not true in config/autoJobs.json');
  const host = String(process.env.DB_HOST || '').trim().toLowerCase();
  if (!host || !cfg.allowedHosts.includes(host)) {
    throw new Error(`Database writes are only allowed on ${cfg.allowedHosts.join(', ') || '(no host listed)'}; this backend uses a different DB_HOST`);
  }
}

/**
 * Works out the row to write. SELECT only.
 * currUsd: a fixed Curr_Usd (test script). bankRate: async function returning { rate, bankUpdatedAt } (the bank-rate API), called only when a row is really going to be built.
 * @returns {Promise<{ ok: boolean, reason?: string, row?: object, exists?: boolean }>}
 */
async function planSilverRateRow({ dateThai, londonFix, cfg, currUsd, bankRate, force = false }) {
  const price = Math.round(Number(londonFix) * 100) / 100;
  if (!Number.isFinite(price) || price <= 0) return { ok: false, reason: `Kitco price "${londonFix}" is not usable` };

  const pool = await getPool();
  const infoId = infoIdOf(dateThai);
  const silverRate = roundSilverRate(price, cfg.offset);

  // force = a manual save (Auto Jobs page buttons): the day may already have a row (staff re-key the rate during the day, so the same InfoId can repeat)
  if (!force) {
    const existing = await pool.request()
      .input('infoId', sql.NVarChar(10), infoId)
      .query('SELECT COUNT(*) AS n FROM CostDB.dbo.Info_UpMatCurr WHERE RTRIM(InfoId) = @infoId');
    if (existing.recordset[0].n > 0) return { ok: false, exists: true, reason: `row ${infoId} already exists` };
  }

  const range = await pool.request()
    .input('rate', sql.NVarChar(50), silverRate)
    .query('SELECT TOP 1 Cost FROM CostDB.dbo.Mat_CllRange WHERE RTRIM(RangePrice) = @rate ORDER BY Code');
  if (!range.recordset.length) return { ok: false, reason: `Mat_CllRange has no row for SilverRate ${silverRate}` };

  let usd = currUsd;
  let usdNote = '';
  if (usd === undefined) {
    const last = await pool.request().query(
      'SELECT TOP 1 Curr_Usd FROM CostDB.dbo.Info_UpMatCurr WHERE Curr_Usd > 0 ORDER BY Modify_Datetime DESC, Idenrify DESC');
    const lastUsd = last.recordset.length ? Number(last.recordset[0].Curr_Usd) : null;

    // Bangkok Bank Buying TT from the API; any problem (no key, timeout, odd value) falls back to the last saved value, the save and the mail go on
    let bank = null;
    let bankProblem = '';
    if (bankRate) {
      try {
        bank = await bankRate();
        bankProblem = jumpProblem(bank.rate, lastUsd);
        if (bankProblem) bank = null;
      } catch (err) {
        bankProblem = err.message;
      }
    }

    if (bank) {
      usd = bank.rate;
      usdNote = `TT ${fixed(usd)} Bangkok Bank ${bank.bankUpdatedAt}${bank.viaNote || ''}`;
    } else if (lastUsd !== null) {
      usd = lastUsd;
      if (bankRate) usdNote = `TT ${fixed(usd)} from the last row (bank rate not used: ${bankProblem})`;
    } else {
      return { ok: false, reason: `no earlier row with a Curr_Usd to carry forward${bankProblem ? ` (bank rate not used: ${bankProblem})` : ''}` };
    }
  }

  return {
    ok: true,
    row: {
      InfoId: infoId,
      Mat_SilverPrc: Number(range.recordset[0].Cost),
      Londonfix: Number(fixed(price)),
      Curr_Usd: Number(fixed(usd)),
      SilverRate: silverRate,
      Modify_User: cfg.modifyUser,
    },
    usdNote,
  };
}

/**
 * Writes the planned row and updates Mat_CllRange in one transaction.
 * Re-checks inside the transaction that the day still has no row (two backends at once cannot both insert), unless force is true.
 * @returns {Promise<{ saved: boolean, reason?: string }>}
 */
async function saveSilverRateRow(row, cfg, { force = false } = {}) {
  assertWriteAllowed(cfg);
  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    if (!force) {
      const guard = await new sql.Request(tx)
        .input('infoId', sql.NVarChar(10), row.InfoId)
        .query('SELECT COUNT(*) AS n FROM CostDB.dbo.Info_UpMatCurr WITH (UPDLOCK, HOLDLOCK) WHERE RTRIM(InfoId) = @infoId');
      if (guard.recordset[0].n > 0) {
        await tx.rollback();
        return { saved: false, reason: `row ${row.InfoId} already exists` };
      }
    }

    await new sql.Request(tx)
      .input('infoId', sql.NVarChar(10), row.InfoId)
      .input('matPrc', sql.Decimal(12, 2), row.Mat_SilverPrc)
      .input('lf', sql.Decimal(12, 2), row.Londonfix)
      .input('usd', sql.Decimal(12, 2), row.Curr_Usd)
      .input('rate', sql.NVarChar(50), row.SilverRate)
      .input('user', sql.NVarChar(20), row.Modify_User)
      .query(`INSERT INTO CostDB.dbo.Info_UpMatCurr (InfoId, Mat_SilverPrc, Londonfix, Curr_Usd, SilverRate, Modify_User, Modify_Datetime)
              VALUES (@infoId, @matPrc, @lf, @usd, @rate, @user, CONVERT(char(19), GETDATE(), 120))`);

    // Same two statements as the legacy form: clear every row, then mark the chosen one
    await new sql.Request(tx).query("UPDATE CostDB.dbo.Mat_CllRange SET Fixprc = 0, Londonfix = ''");
    const marked = await new sql.Request(tx)
      .input('lfText', sql.NVarChar(50), fixed(row.Londonfix))
      .input('rate', sql.NVarChar(50), row.SilverRate)
      .query('UPDATE CostDB.dbo.Mat_CllRange SET Fixprc = 1, Londonfix = @lfText WHERE RTRIM(RangePrice) = @rate');
    if (!marked.rowsAffected[0]) throw new Error(`Mat_CllRange row for ${row.SilverRate} vanished, nothing was saved`);

    await tx.commit();
    return { saved: true };
  } catch (err) {
    try { await tx.rollback(); } catch { /* already rolled back */ }
    throw err;
  }
}

/**
 * One call for the job: plan, then save. Never throws for "nothing to do" cases.
 * force: only a manual save from the Auto Jobs page passes true (skips the "day already has a row" check, everything else still applies).
 * @returns {Promise<{ status: 'saved'|'exists'|'skipped', message: string, row?: object }>}
 */
async function recordSilverRate({ dateThai, londonFix, jobConfig, force = false }) {
  const cfg = readDbWriteConfig(jobConfig);
  assertWriteAllowed(cfg);
  const plan = await planSilverRateRow({ dateThai, londonFix, cfg, force, bankRate: cfg.ttFromBankApi ? () => getBblTtBuying() : undefined });
  if (!plan.ok) return { status: plan.exists ? 'exists' : 'skipped', message: plan.reason };
  const result = await saveSilverRateRow(plan.row, cfg, { force });
  if (!result.saved) return { status: 'exists', message: result.reason };
  return { status: 'saved', message: `saved ${plan.row.InfoId} (SilverRate ${plan.row.SilverRate}${plan.usdNote ? `, ${plan.usdNote}` : ''})`, row: plan.row };
}

/**
 * The day's rows in Info_UpMatCurr, oldest first (SELECT only). Used by the Auto Jobs page to compare with the Kitco price.
 * @returns {Promise<{ time: string, londonFix: number, silverRate: string, matSilverPrc: number, currUsd: number, user: string }[]>}
 */
async function readDayRows(dateThai) {
  const pool = await getPool();
  const result = await pool.request()
    .input('infoId', sql.NVarChar(10), infoIdOf(dateThai))
    .query(`SELECT CONVERT(char(8), Modify_Datetime, 108) AS time, Londonfix, RTRIM(SilverRate) AS silverRate, Mat_SilverPrc, Curr_Usd, RTRIM(Modify_User) AS userName
              FROM CostDB.dbo.Info_UpMatCurr WITH (NOLOCK)
             WHERE RTRIM(InfoId) = @infoId
             ORDER BY Modify_Datetime, Idenrify`);
  return result.recordset.map((r) => ({
    time: r.time, londonFix: Number(r.Londonfix), silverRate: r.silverRate, matSilverPrc: Number(r.Mat_SilverPrc), currUsd: Number(r.Curr_Usd), user: r.userName,
  }));
}

module.exports = {
  readDayRows,
  infoIdOf, roundSilverRate, readDbWriteConfig, assertWriteAllowed, planSilverRateRow, saveSilverRateRow, recordSilverRate,
};
