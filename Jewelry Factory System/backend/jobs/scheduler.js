/**
 * Auto Jobs scheduler (runs inside the backend process, Thailand time).
 *
 * The timer always runs (server.js starts it), but a tick does nothing while the scheduler switch is off.
 * Switch = the choice saved from the Auto Jobs page (data/auto-jobs-scheduler.json), else AUTO_JOBS_ENABLED in .env
 * (see schedulerSwitch.js). Turning it off never stops an attempt that is already running; it only stops new runs and retries.
 * Config: config/autoJobs.json (per job: enabled, time "HH:MM" or times ["HH:MM", ...] for several rounds a day,
 *         retryEveryMinutes, giveUpAfterMinutes, to/cc/bcc). Every (job, time) pair is a "slot" with its own state entry
 *         and retries (see jobSlots in jobConfig.js); a job with one `time` keeps the plain job id as its state key.
 * State: data/auto-jobs-state.json = what the Auto Jobs page shows: per job today's status, step progress,
 *        price and per-address mail server answers, plus a short history. It survives restarts, so a
 *        restart never sends the same day's mail twice.
 *
 * Every 30 seconds each slot of each enabled job is checked:
 *   - not one of the job's run days (runDays.js)  -> not woken: no run, no state, no history row
 *   - before its time today                      -> wait
 *   - already ok / skipped / gave up today       -> nothing
 *   - failed earlier today                       -> retry every retryEveryMinutes
 *   - more than giveUpAfterMinutes past its time -> give up (also the limit for catching up after a late start)
 * Run this on ONE machine only, otherwise the mail is sent once per machine.
 */
const fs = require('fs');
const path = require('path');
const { loadConfig, jobSlots } = require('./jobConfig');
const { thaiClock, parseTime } = require('./thaiTime');
const { hasRunDays, isRunDay } = require('./runDays');
const { isSchedulerEnabled } = require('./schedulerSwitch');

const TICK_MS = 30 * 1000;
const HISTORY_LIMIT = 200;
const DEFAULT_STATE_PATH = path.join(__dirname, '..', 'data', 'auto-jobs-state.json');

/** Reads the state file fresh from disk (the status API uses this; the file is the single source of truth). */
function readState(statePath = DEFAULT_STATE_PATH) {
  try {
    const parsed = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    return { jobs: parsed.jobs || {}, history: Array.isArray(parsed.history) ? parsed.history : [] };
  } catch {
    return { jobs: {}, history: [] };
  }
}

function freshSteps(job) {
  return Object.fromEntries((job.steps || []).map((s) => [s.key, { state: 'pending', at: null }]));
}

function createScheduler({ jobs, readConfig = loadConfig, statePath = DEFAULT_STATE_PATH, clock = () => new Date(), log = console, isEnabled = () => isSchedulerEnabled() }) {
  for (const [id, job] of Object.entries(jobs)) hasRunDays(job, id); // a bad runDays stops the start-up, not one silent job
  const running = new Set();
  const warned = new Set();
  let timer = null;
  let ticking = false;
  let lastEnabled = null;
  const state = readState(statePath);

  function saveState() {
    try {
      fs.mkdirSync(path.dirname(statePath), { recursive: true });
      const tmp = `${statePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
      fs.renameSync(tmp, statePath);
    } catch (err) {
      log.error(`❌ [AUTO JOBS] Cannot save state: ${err.message}`);
    }
  }

  function pushHistory(slot, id, dateThai, status, message) {
    const entry = { at: clock().toISOString(), jobId: id, date: dateThai, status, message };
    if (slot.multi) entry.round = slot.time;
    state.history.push(entry);
    if (state.history.length > HISTORY_LIMIT) state.history = state.history.slice(-HISTORY_LIMIT);
  }

  // Final result of a check (ok / skipped / gave_up). Keeps the step progress and answers already stored.
  function finish(slot, id, dateThai, status, message, extra = {}) {
    const previous = state.jobs[slot.key] && state.jobs[slot.key].date === dateThai ? state.jobs[slot.key] : {};
    state.jobs[slot.key] = { ...previous, ...extra, date: dateThai, status, message, lastAttemptAt: clock().toISOString() };
    pushHistory(slot, id, dateThai, status, message);
    saveState();
  }

  function warnOnce(key, message) {
    if (warned.has(key)) return;
    warned.add(key);
    log.error(message);
  }

  async function runJob(id, slot, job, cfg, jobCfg, now, previous) {
    const key = slot.key;
    running.add(id); // by job id: two rounds of one job never run at the same time
    const attempts = (previous && previous.date === now.date ? previous.attempts : 0) + 1;
    const startedAt = clock().toISOString();
    state.jobs[key] = {
      date: now.date, status: 'running', attempts, startedAt, lastAttemptAt: startedAt,
      message: 'Running', steps: freshSteps(job), data: {}, recipients: [],
    };
    saveState();

    // The job reports each step; the page shows it live
    const report = (stepKey, stepState) => {
      const current = state.jobs[key];
      if (!current || !current.steps || !current.steps[stepKey]) return;
      current.steps[stepKey] = { state: stepState, at: stepState === 'active' ? null : clock().toISOString() };
      saveState();
    };

    try {
      const round = slot.multi ? { time: slot.time, index: slot.index, count: slot.count, times: slot.times } : undefined;
      const result = await job.run({ jobConfig: jobCfg, allowedDomains: cfg.allowedDomains, dateThai: now.date, report, round });
      const steps = { ...state.jobs[key].steps };
      if (result.status === 'skipped') for (const stepKey of Object.keys(steps)) steps[stepKey] = { state: 'skipped', at: null };
      finish(slot, id, now.date, result.status, result.message, { steps, data: result.data || {}, recipients: result.recipientResults || [], attempts });
      log.log(`${result.status === 'ok' ? '✅' : 'ℹ️'} [AUTO JOBS] ${key} ${now.date}: ${result.message}`);
    } catch (err) {
      const current = state.jobs[key];
      const at = clock().toISOString();
      for (const [stepKey, step] of Object.entries(current.steps || {})) {
        if (step.state === 'active') current.steps[stepKey] = { state: 'failed', at };
      }
      finish(slot, id, now.date, 'retrying', err.message, { attempts });
      log.error(`❌ [AUTO JOBS] ${key} ${now.date} attempt ${attempts} failed: ${err.message}`);
    } finally {
      running.delete(id);
    }
  }

  async function tick() {
    if (ticking) return;
    ticking = true;
    try {
      // Switch off: start nothing new (no run, no retry, no give-up bookkeeping). An attempt already running is left alone.
      const enabled = isEnabled();
      if (enabled !== lastEnabled) {
        if (lastEnabled !== null) log.log(`⏰ [AUTO JOBS] Scheduler switched ${enabled ? 'on' : 'off'}`);
        lastEnabled = enabled;
      }
      if (!enabled) return;

      let cfg;
      try {
        cfg = readConfig();
        warned.delete('config');
      } catch (err) {
        warnOnce('config', `❌ [AUTO JOBS] ${err.message}`);
        return;
      }

      const now = thaiClock(clock());
      for (const [id, jobCfg] of Object.entries(cfg.jobs)) {
        if (!isEnabled()) break; // switched off while an earlier job of this tick was running
        const job = jobs[id];
        if (!job) { warnOnce(`unknown:${id}`, `❌ [AUTO JOBS] config has job "${id}" but no code for it`); continue; }
        if (!jobCfg || jobCfg.enabled === false || running.has(id)) continue;
        if (!isRunDay(job, now.date)) continue; // a job with runDays (Fridays only, ...) is not woken on the other days

        let slots;
        try { slots = jobSlots(id, jobCfg); } catch (err) { warnOnce(`time:${id}`, `❌ [AUTO JOBS] ${id}: ${err.message}`); continue; }

        for (const slot of slots) {
          if (!isEnabled()) break;
          if (running.has(id)) break;
          const key = slot.key;
          const scheduled = parseTime(slot.time);
          if (now.minutes < scheduled) continue;

          let previous = state.jobs[key];
          const today = previous && previous.date === now.date;

          // The backend stopped while this slot was running (it is not running in this process)
          if (today && previous.status === 'running') {
            if (previous.steps && previous.steps.send && previous.steps.send.state === 'done') {
              // The mail had already gone out: never send it again
              finish(slot, id, now.date, 'ok', 'Sent, but the backend stopped before the result was saved');
              log.log(`ℹ️ [AUTO JOBS] ${key} ${now.date}: mail was sent before the backend stopped, not sending again`);
              continue;
            }
            finish(slot, id, now.date, 'retrying', 'Interrupted: the backend stopped while this job was running');
            previous = state.jobs[key];
          }
          if (today && previous.status !== 'retrying') continue; // ok / skipped / gave_up

          const retryEvery = Number(jobCfg.retryEveryMinutes) > 0 ? Number(jobCfg.retryEveryMinutes) : 5;
          const giveUpAfter = Number(jobCfg.giveUpAfterMinutes) > 0 ? Number(jobCfg.giveUpAfterMinutes) : 120;

          if (now.minutes - scheduled > giveUpAfter) {
            const attempts = today ? previous.attempts : 0;
            const message = today
              ? `Gave up after ${attempts} attempt(s): ${previous.message}`
              : `Missed: backend was not running within ${giveUpAfter} minutes after ${slot.time}`;
            finish(slot, id, now.date, 'gave_up', message, { attempts });
            log.error(`❌ [AUTO JOBS] ${key} ${now.date}: ${message}`);
            continue;
          }

          if (today && clock().getTime() - Date.parse(previous.lastAttemptAt) < retryEvery * 60 * 1000) continue;
          await runJob(id, slot, job, cfg, jobCfg, now, previous);
        }
      }
    } finally {
      ticking = false;
    }
  }

  function start() {
    if (timer) return;
    log.log(`⏰ [AUTO JOBS] Scheduler started (Thai time). Known jobs: ${Object.keys(jobs).join(', ')}`);
    tick();
    timer = setInterval(tick, TICK_MS);
  }

  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  return { start, stop, tick, getState: () => state, isStarted: () => timer !== null };
}

const defaultScheduler = createScheduler({ jobs: require('./registry') });

module.exports = {
  createScheduler,
  readState,
  DEFAULT_STATE_PATH,
  start: defaultScheduler.start,
  stop: defaultScheduler.stop,
  isStarted: defaultScheduler.isStarted,
};
