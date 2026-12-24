/**
 * Route:        GET  /api/admin/auto-jobs/status
 *               POST /api/admin/auto-jobs/scheduler  body { enabled: true | false }
 *               POST /api/admin/auto-jobs/:id/test
 *               POST /api/admin/auto-jobs/:id/run   body { action: 'mail' | 'save' | 'both' }
 *               GET  /api/admin/auto-jobs/:id/peek
 *               GET  /api/admin/auto-jobs/:id/preview
 *               GET  /api/admin/auto-jobs/:id/excel
 *               GET  /api/admin/auto-jobs/silverRate/baht-table
 *               POST /api/admin/auto-jobs/silverRate/baht-table  body { enabled: true | false }
 *               GET  /api/admin/auto-jobs/approveDate/excel-switch
 *               POST /api/admin/auto-jobs/approveDate/excel-switch  body { enabled: true | false }
 *               GET  /api/admin/auto-jobs/test-address
 *               POST /api/admin/auto-jobs/test-address  body { address: 'name@clljewelry.com' | '' }
 * Page/Menu:    Security & Audit > Auto Jobs (menu id `admin-auto-jobs`) — admin only
 * Description:  Status of the Auto Jobs (silver rate mail, approve date mail, sales target mail, old pending orders mail): today's state per round, step progress, mail server
 *               answers per address and the run history, read from data/auto-jobs-state.json and
 *               config/autoJobs.json. The test endpoint sends ONE test mail of a job (Old Pending: one per sales group with orders): the same
 *               mail as the real one, ONLY to the test address, never to the job's recipients (at most once a minute per job). The test address
 *               is the one set on the page (test-address endpoints), else "testTo" in config/autoJobs.json (jobs/jobConfig.js, testOverrides).
 *               The run endpoint is the manual button: it really sends and/or saves now (silver rate: the latest Kitco price, see
 *               jobs/silverRateJob.js, mode), at most once every 20 seconds per job; the save needs jobs.<id>.dbWrite.enabled and an allowed DB_HOST.
 *               For the silver rate job the press shares one lock with the scheduled round (409 while the round is working) and, when it really
 *               did its work after the round time, ends today's round so the schedule does not send or save again; every press that worked
 *               adds one line to the history (jobs/scheduler.js, runManual).
 *               The peek endpoint returns what the Run now panel shows, SELECT only: the current Kitco bar and today's database rows
 *               (silver rate), the orders the next mail would hold (approve date), the month to date against the target (sales target), or
 *               the sales names with old pending orders, their group and Excel file name and the mails a send would make (old pending).
 *               The preview endpoint returns the mail as it would be sent now (subject + HTML, silver charts embedded); it sends and saves nothing.
 *               The excel endpoint (approve date only) downloads the Excel file of the orders the next mail would hold, the same file the mail carries
 *               (jobs/approveExcel.js); 404 when nothing is waiting. Read only: nothing is sent or saved.
 *               The scheduler endpoint is the On/Off switch on the page: it saves the choice in data/auto-jobs-scheduler.json
 *               (this machine only, see jobs/schedulerSwitch.js). It never stops an attempt that is already running.
 *               The baht-table endpoints are the On/Off switch of the THB per kilo table in the silver mail: the choice is saved in
 *               data/silver-mail-options.json (this machine only, see jobs/silverMailOptions.js; no file = on). Every silver mail from then on
 *               follows it (08:00, Run now, test mail, Preview); the database save does not read it.
 *               The excel-switch endpoints are the On/Off switch of the Excel file on the Approve Date mail: the choice is saved in
 *               data/approve-date-options.json (this machine only, see jobs/approveMailOptions.js; no file = off). Every Approve Date mail from then on
 *               follows it (scheduled rounds, Run now, test mail); the Download Excel button and the ledger do not read it.
 *               The test-address endpoints read and set the test address: exactly one company address (allowedDomains), saved in
 *               data/auto-jobs-test-to.json (this machine only, see jobs/testMailOptions.js); an empty address clears it (the config's "testTo"
 *               is used again). GET also returns the config's "testTo" and the address a test uses now (effective) and where it comes from.
 * Data boundary: the approve date job only SELECTs (OrdRecHD / OrdRecDT), the sales target job only SELECTs one view (VW_Web_SalesAllOrdersHD)
 *               and the old pending job only SELECTs OrdHD / OrdDT. The only database write is the controlled silver rate save (CLAUDE.md exception 4, ITSP and CLLDBS only), reached only
 *               through the run endpoint (admin) or the scheduler. Nothing secret is returned (no SMTP settings).
 */
const express = require('express');
const router = express.Router();
const { loadConfig, testOverrides } = require('../jobs/jobConfig');
const jobs = require('../jobs/registry');
const { readState, isStarted, runManual } = require('../jobs/scheduler');
const { isSchedulerEnabled, writeSwitch } = require('../jobs/schedulerSwitch');
const { readBahtTableSwitch, writeBahtTableSwitch } = require('../jobs/silverMailOptions');
const { readExcelSwitch, writeExcelSwitch } = require('../jobs/approveMailOptions');
const { readTestAddress, writeTestAddress } = require('../jobs/testMailOptions');
const { buildStatus } = require('../jobs/statusView');
const { todayThai } = require('../jobs/thaiTime');
const { XLSX_TYPE } = require('../jobs/excelFormat');

const TEST_COOLDOWN_MS = 60 * 1000;
const RUN_COOLDOWN_MS = 20 * 1000;
const RUN_ACTIONS = new Set(['mail', 'save', 'both']);
const lastRun = new Map();
const lastTest = new Map();
const previewing = new Set();
const testing = new Set();

// Status (live read of the state file and the config)
router.get('/status', (req, res) => {
  try {
    let config = null;
    let configError = null;
    try {
      config = loadConfig();
    } catch (err) {
      configError = err.message;
    }
    const data = buildStatus({
      config,
      configError,
      state: readState(),
      jobs,
      schedulerEnabled: isSchedulerEnabled() && isStarted(),
    });
    res.json({ ok: true, data });
  } catch (err) {
    console.error('❌ [AUTO JOBS] status:', err.message);
    res.status(500).json({ ok: false, error: 'Failed to read the Auto Jobs status' });
  }
});

// Scheduler On/Off switch: saves the choice on this machine (no database); the scheduler reads it on its next tick
router.post('/scheduler', (req, res) => {
  try {
    const enabled = req.body && req.body.enabled;
    if (typeof enabled !== 'boolean') return res.status(400).json({ ok: false, error: 'enabled must be true or false' });
    const by = req.user && req.user.username ? req.user.username : 'admin';
    const saved = writeSwitch(enabled, by);
    console.log(`⏰ [AUTO JOBS] scheduler switched ${enabled ? 'on' : 'off'} by ${by}`);
    res.json({ ok: true, data: { schedulerEnabled: saved.enabled && isStarted() } });
  } catch (err) {
    console.error('❌ [AUTO JOBS] scheduler switch:', err.message);
    res.status(500).json({ ok: false, error: 'Failed to save the scheduler switch' });
  }
});

// Baht table On/Off switch of the silver mail (saved on this machine, no database); the next silver mail follows it
router.get('/silverRate/baht-table', (req, res) => {
  try {
    res.json({ ok: true, data: readBahtTableSwitch() });
  } catch (err) {
    console.error('❌ [AUTO JOBS] baht table switch read:', err.message);
    res.status(500).json({ ok: false, error: 'Failed to read the baht table switch' });
  }
});

router.post('/silverRate/baht-table', (req, res) => {
  try {
    const enabled = req.body && req.body.enabled;
    if (typeof enabled !== 'boolean') return res.status(400).json({ ok: false, error: 'enabled must be true or false' });
    const by = req.user && req.user.username ? req.user.username : 'admin';
    const saved = writeBahtTableSwitch(enabled, by);
    console.log(`⏰ [AUTO JOBS] silver mail baht table switched ${enabled ? 'on' : 'off'} by ${by}`);
    res.json({ ok: true, data: saved });
  } catch (err) {
    console.error('❌ [AUTO JOBS] baht table switch:', err.message);
    res.status(500).json({ ok: false, error: 'Failed to save the baht table switch' });
  }
});

// Excel file On/Off switch of the Approve Date mail (saved on this machine, no database); the next Approve Date mail follows it
router.get('/approveDate/excel-switch', (req, res) => {
  try {
    res.json({ ok: true, data: readExcelSwitch() });
  } catch (err) {
    console.error('❌ [AUTO JOBS] excel switch read:', err.message);
    res.status(500).json({ ok: false, error: 'Failed to read the Excel switch' });
  }
});

router.post('/approveDate/excel-switch', (req, res) => {
  try {
    const enabled = req.body && req.body.enabled;
    if (typeof enabled !== 'boolean') return res.status(400).json({ ok: false, error: 'enabled must be true or false' });
    const by = req.user && req.user.username ? req.user.username : 'admin';
    const saved = writeExcelSwitch(enabled, by);
    console.log(`⏰ [AUTO JOBS] approve date mail Excel file switched ${enabled ? 'on' : 'off'} by ${by}`);
    res.json({ ok: true, data: saved });
  } catch (err) {
    console.error('❌ [AUTO JOBS] excel switch:', err.message);
    res.status(500).json({ ok: false, error: 'Failed to save the Excel switch' });
  }
});

// Test address (saved on this machine, no database): the page setting, the config's "testTo", and the one a test uses now
function testAddressView(config) {
  const page = readTestAddress();
  const configTo = config && typeof config.testTo === 'string' && config.testTo.trim() ? config.testTo.trim() : null;
  const effective = testOverrides(config).to || null;
  return { ...page, configTo, effective, source: page.address ? 'page' : effective ? 'config' : null };
}

const readConfigOrNull = () => {
  try {
    return loadConfig();
  } catch {
    return null; // a config problem is shown by the status; the page setting still works
  }
};

router.get('/test-address', (req, res) => {
  try {
    res.json({ ok: true, data: testAddressView(readConfigOrNull()) });
  } catch (err) {
    console.error('❌ [AUTO JOBS] test address read:', err.message);
    res.status(500).json({ ok: false, error: 'Failed to read the test address' });
  }
});

router.post('/test-address', (req, res) => {
  try {
    const address = req.body ? req.body.address : undefined;
    if (address !== null && typeof address !== 'string') return res.status(400).json({ ok: false, error: 'address must be text (empty to clear it)' });
    let config;
    try {
      config = loadConfig();
    } catch (err) {
      return res.status(400).json({ ok: false, error: `Fix config/autoJobs.json first: ${err.message}` });
    }
    const by = req.user && req.user.username ? req.user.username : 'admin';
    const saved = writeTestAddress(address, by, config.allowedDomains);
    console.log(`📨 [AUTO JOBS] test address ${saved.address ? `set to ${saved.address}` : 'cleared (config testTo is used)'} by ${by}`);
    res.json({ ok: true, data: testAddressView(config) });
  } catch (err) {
    if (err.badAddress === true) return res.status(400).json({ ok: false, error: err.message });
    console.error('❌ [AUTO JOBS] test address:', err.message);
    res.status(500).json({ ok: false, error: 'Failed to save the test address' });
  }
});

// Test mail: the same mail as the real run, only to the test address (page setting, else "testTo" in the config); no state, history, ledger or database row is written
router.post('/:id/test', async (req, res) => {
  const { id } = req.params;
  try {
    const job = Object.prototype.hasOwnProperty.call(jobs, id) ? jobs[id] : null;
    if (!job) return res.status(404).json({ ok: false, error: 'Unknown job' });

    const wait = (lastTest.get(id) || 0) + TEST_COOLDOWN_MS - Date.now();
    if (testing.has(id) || wait > 0) {
      return res.status(429).json({ ok: false, error: `Please wait ${Math.max(1, Math.ceil(wait / 1000))} seconds before another test` });
    }

    const config = loadConfig();
    const jobConfig = config.jobs[id];
    if (!jobConfig) return res.status(404).json({ ok: false, error: 'This job is not in config/autoJobs.json' });
    const overrides = testOverrides(config);
    if (!overrides.to) return res.status(400).json({ ok: false, error: 'Set the test address on this page (or "testTo" in config/autoJobs.json) first: a test mail goes only to that address' });

    testing.add(id);
    lastTest.set(id, Date.now());
    try {
      const result = await job.run({ jobConfig, allowedDomains: config.allowedDomains, dateThai: todayThai(), test: true, overrides });
      console.log(`📨 [AUTO JOBS] test mail for ${id} by ${req.user && req.user.username ? req.user.username : 'admin'}: ${result.message}`);
      res.json({ ok: true, data: { status: result.status, message: result.message } });
    } finally {
      testing.delete(id);
    }
  } catch (err) {
    console.error('❌ [AUTO JOBS] test:', err.message);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Manual run (Run now button): really sends and/or saves, now (silver rate: with the latest Kitco price)
router.post('/:id/run', async (req, res) => {
  const { id } = req.params;
  const action = req.body && req.body.action;
  const lastBefore = lastRun.get(id); // put back when a press is refused (409)
  try {
    const job = Object.prototype.hasOwnProperty.call(jobs, id) ? jobs[id] : null;
    if (!job) return res.status(404).json({ ok: false, error: 'Unknown job' });
    if (!RUN_ACTIONS.has(action)) return res.status(400).json({ ok: false, error: 'action must be mail, save or both' });

    const wait = (lastRun.get(id) || 0) + RUN_COOLDOWN_MS - Date.now();
    if (testing.has(id) || wait > 0) {
      return res.status(429).json({ ok: false, error: `Please wait ${Math.max(1, Math.ceil(wait / 1000))} seconds before the next run` });
    }

    const config = loadConfig();
    const jobConfig = config.jobs[id];
    if (!jobConfig) return res.status(404).json({ ok: false, error: 'This job is not in config/autoJobs.json' });

    testing.add(id);
    lastRun.set(id, Date.now());
    try {
      const user = req.user && req.user.username ? req.user.username : 'admin';
      // runManual (jobs/scheduler.js): for the silver rate job the press shares the lock with the scheduled round and ends today's round when it really did its work
      const { result, note } = await runManual({ id, job, jobCfg: jobConfig, allowedDomains: config.allowedDomains, action, user });
      console.log(`▶️ [AUTO JOBS] manual ${action} for ${id} by ${user}: ${result.message}${note ? ` | ${note}` : ''}`);
      res.json({ ok: true, data: { status: result.status, message: note ? `${result.message} | ${note}` : result.message } });
    } finally {
      testing.delete(id);
    }
  } catch (err) {
    if (err.roundBusy === true) {
      // The scheduled round is working: the press did not run, so it starts no cooldown
      if (lastBefore === undefined) lastRun.delete(id); else lastRun.set(id, lastBefore);
      return res.status(409).json({ ok: false, error: err.message });
    }
    console.error('❌ [AUTO JOBS] manual run:', err.message);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// What the Run now panel shows (read only): silver = current Kitco price and today's database rows; others = what the next mail would hold
router.get('/:id/peek', async (req, res) => {
  const { id } = req.params;
  try {
    const job = Object.prototype.hasOwnProperty.call(jobs, id) ? jobs[id] : null;
    if (!job || typeof job.peek !== 'function') return res.status(404).json({ ok: false, error: 'Unknown job' });
    res.json({ ok: true, data: await job.peek() });
  } catch (err) {
    console.error('❌ [AUTO JOBS] peek:', err.message);
    res.status(500).json({ ok: false, error: 'Failed to read the current data' });
  }
});

// Download of the Excel file the next mail would carry (read only; a job without an excel() function has none)
router.get('/:id/excel', async (req, res) => {
  const { id } = req.params;
  try {
    const job = Object.prototype.hasOwnProperty.call(jobs, id) ? jobs[id] : null;
    if (!job || typeof job.excel !== 'function') return res.status(404).json({ ok: false, error: 'This job has no Excel file' });
    if (previewing.has(id)) return res.status(429).json({ ok: false, error: 'The file is already being built, please wait' });
    previewing.add(id);
    try {
      const file = await job.excel();
      res.set({
        'Content-Type': XLSX_TYPE,
        'Content-Disposition': `attachment; filename="${file.filename.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
        'Cache-Control': 'no-store',
      });
      res.send(file.content);
    } finally {
      previewing.delete(id);
    }
  } catch (err) {
    if (err.noOrders === true) return res.status(404).json({ ok: false, error: err.message });
    console.error('❌ [AUTO JOBS] excel:', err.message);
    res.status(500).json({ ok: false, error: 'Failed to build the Excel file' });
  }
});

// Preview of the mail as it would be sent now (read only: SELECTs and, for silver, Kitco; nothing sent or saved)
router.get('/:id/preview', async (req, res) => {
  const { id } = req.params;
  try {
    const job = Object.prototype.hasOwnProperty.call(jobs, id) ? jobs[id] : null;
    if (!job || typeof job.preview !== 'function') return res.status(404).json({ ok: false, error: 'This job has no preview' });
    if (previewing.has(id)) return res.status(429).json({ ok: false, error: 'A preview is already being built, please wait' });
    previewing.add(id);
    try {
      res.json({ ok: true, data: await job.preview() });
    } finally {
      previewing.delete(id);
    }
  } catch (err) {
    console.error('❌ [AUTO JOBS] preview:', err.message);
    res.status(500).json({ ok: false, error: err.message });
  }
});

module.exports = router;
