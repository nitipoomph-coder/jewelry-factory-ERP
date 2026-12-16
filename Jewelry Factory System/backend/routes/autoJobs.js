/**
 * Route:        GET  /api/admin/auto-jobs/status
 *               POST /api/admin/auto-jobs/:id/test
 * Page/Menu:    Security & Audit > Auto Jobs (menu id `admin-auto-jobs`) — admin only
 * Description:  Status of the Auto Jobs (silver rate mail ...): today's state, step progress, mail server
 *               answers per address and the run history, read from data/auto-jobs-state.json and
 *               config/autoJobs.json. The test endpoint sends ONE [TEST] mail of a job to the recipients
 *               in the config (at most once a minute per job).
 * Data boundary: no database access. Nothing secret is returned (no SMTP settings).
 */
const express = require('express');
const router = express.Router();
const { loadConfig } = require('../jobs/jobConfig');
const jobs = require('../jobs/registry');
const { readState, isStarted } = require('../jobs/scheduler');
const { buildStatus } = require('../jobs/statusView');
const { todayThai } = require('../services/silverPriceService');

const TEST_COOLDOWN_MS = 60 * 1000;
const lastTest = new Map();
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
      schedulerEnabled: process.env.AUTO_JOBS_ENABLED === 'true' && isStarted(),
    });
    res.json({ ok: true, data });
  } catch (err) {
    console.error('❌ [AUTO JOBS] status:', err.message);
    res.status(500).json({ ok: false, error: 'Failed to read the Auto Jobs status' });
  }
});

// Test mail: same mail as the real run, subject starts with [TEST], no state or history is written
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

    testing.add(id);
    lastTest.set(id, Date.now());
    try {
      const result = await job.run({ jobConfig, allowedDomains: config.allowedDomains, dateThai: todayThai(), test: true });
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

module.exports = router;
