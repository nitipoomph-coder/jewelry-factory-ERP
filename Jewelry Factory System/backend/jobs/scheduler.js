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
 * Run now buttons (routes/autoJobs.js -> runManual below): a job that has manualRunEndsRound (the silver rate job) shares the `running` lock
 *   with the scheduler. A press is refused while the round is working and the round leaves the job alone while a press is working.
 *   A press that really did its work (the job decides) after the round time ends that round, so the schedule never sends or saves
 *   the same thing twice; the page then shows the real steps, mail server answers and price of the press. Every press leaves one history line.
 * Run this on ONE machine only, otherwise the mail is sent once per machine.
 */
const path = require('path');
const { loadConfig, jobSlots, retrySettings } = require('./jobConfig');
const { readJson, writeJsonAtomic } = require('./jsonFile');
const { thaiClock, thaiNow, parseTime } = require('./thaiTime');
const { hasRunDays, isRunDay } = require('./runDays');
const { isSchedulerEnabled } = require('./schedulerSwitch');

const TICK_MS = 30 * 1000;
const HISTORY_LIMIT = 200;
const DEFAULT_STATE_PATH = path.join(__dirname, '..', 'data', 'auto-jobs-state.json');
const MANUAL_LABELS = { mail: 'Send mail', save: 'Save to database', both: 'Save and send mail' }; // the names of the buttons on the page

/** Reads the state file fresh from disk (the status API uses this; the file is the single source of truth). */
function readState(statePath = DEFAULT_STATE_PATH) {
  const parsed = readJson(statePath);
  if (!parsed || typeof parsed !== 'object') return { jobs: {}, history: [] };
  return { jobs: parsed.jobs || {}, history: Array.isArray(parsed.history) ? parsed.history : [] };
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
      writeJsonAtomic(statePath, state);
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

  // ---- Run now buttons (manual runs) ----

  /**
   * One manual run of a job (a Run now button on the Auto Jobs page).
   * A job without manualRunEndsRound runs exactly as before: no lock, nothing written to the state.
   * A job with it shares the lock with the scheduler: the press is refused (status 409) while the scheduled round or another press is
   * working, and the scheduler leaves the job alone while a press is working. After the run, recordManualRun writes what really happened.
   * @returns {Promise<{ result: object, note: string }>} note = a sentence for the page about what the press did to today's round ('' = nothing to say)
   */
  async function runManual({ id, job, jobCfg, allowedDomains, action, user }) {
    const today = thaiClock(clock()).date;
    if (typeof job.manualRunEndsRound !== 'function') {
      return { result: await job.run({ jobConfig: jobCfg, allowedDomains, dateThai: today, mode: action }), note: '' };
    }
    if (running.has(id)) {
      const busy = new Error('The scheduled round of this job is working right now. Wait a moment, look at its card, then press again if it is still needed.');
      busy.status = 409;
      busy.roundBusy = true; // the route tells this refusal from any other error that happens to carry a status
      throw busy;
    }
    running.add(id); // taken at once, with no await since the check above: the tick cannot slip in between
    try {
      const reported = {};
      const report = (stepKey, stepState) => { reported[stepKey] = { state: stepState, at: stepState === 'active' ? null : clock().toISOString() }; };
      const result = await job.run({ jobConfig: jobCfg, allowedDomains, dateThai: today, mode: action, report });
      let note;
      try {
        note = recordManualRun({ id, job, jobCfg, action, user, result, reported });
      } catch (err) {
        // The press itself worked (the mail may be out): never turn that into an error for the user
        log.error(`❌ [AUTO JOBS] ${id}: the manual run worked but could not be written to the state: ${err.message}`);
        note = 'The run worked, but it could not be written to the page, so the schedule may still run.';
      }
      return { result, note };
    } finally {
      running.delete(id);
    }
  }

  /**
   * Writes what a finished manual run really did. Only a run whose result is 'ok' is written; a skipped run changes nothing.
   * It never writes the status 'running' (after a restart that would look like an interrupted round) and never changes a round that is already ok.
   * Every written run gets one history line. The run also ends the round (status ok, with the real steps, mail server answers and price of the press)
   * only when the job says so (job.manualRunEndsRound), the round's time has come today, the job is on and today is one of its run days.
   * @returns {string} the sentence the page shows after the press
   */
  function recordManualRun({ id, job, jobCfg, action, user, result, reported }) {
    if (!result || result.status !== 'ok') return '';
    const now = thaiNow(clock());
    const message = `Run now "${MANUAL_LABELS[action] || action}" by ${user} at ${now.hhmm}: ${result.message}`;

    let slots = [];
    try { slots = jobSlots(id, jobCfg); } catch { slots = []; } // a bad config is reported by the tick
    const due = slots.filter((s) => parseTime(s.time) <= now.minutes);
    const slot = due.length ? due[due.length - 1] : null; // the round that matters now: the latest one whose time has come
    const previous = slot && state.jobs[slot.key] && state.jobs[slot.key].date === now.date ? state.jobs[slot.key] : null;
    const addLine = () => { pushHistory(slot || { multi: false }, id, now.date, 'ok', message); saveState(); };

    if (!slot) {
      addLine();
      return slots.length ? `Pressed before ${slots[0].time}: the scheduled round still runs at ${slots[0].time}.` : '';
    }
    if (previous && previous.status === 'ok') {
      addLine();
      return `Today's ${slot.time} round was already done, so this was an extra run.`;
    }
    if (jobCfg.enabled === false || !isRunDay(job, now.date)) {
      addLine();
      return '';
    }
    if (!job.manualRunEndsRound({ action, result, dateThai: now.date })) {
      addLine();
      return "Not counted as today's round, so the scheduled round still runs.";
    }

    const stamp = clock().toISOString();
    const steps = Object.fromEntries((job.steps || []).map((s) => {
      const step = reported[s.key];
      if (!step) return [s.key, { state: 'skipped', at: null }]; // this press did not do that step: never show it as done
      return [s.key, step.state === 'active' ? { state: 'failed', at: stamp } : step];
    }));
    finish(slot, id, now.date, 'ok', message, {
      startedAt: previous && previous.startedAt ? previous.startedAt : stamp,
      attempts: (previous ? previous.attempts || 0 : 0) + 1,
      steps,
      data: result.data || (result.price ? { price: result.price.open } : {}),
      recipients: result.recipientResults || [],
    });
    let rest = '';
    if (action === 'save') rest = `, so no mail will be sent unless you press "${MANUAL_LABELS.mail}"`;
    if (action === 'mail') rest = `, so nothing will be saved to the database unless you press "${MANUAL_LABELS.save}"`;
    return `Today's ${slot.time} round is marked done: the schedule will not run again today${rest}.`;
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

          const { retryEvery, giveUpAfter } = retrySettings(jobCfg);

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

  return { start, stop, tick, runManual, isRunning: (id) => running.has(id), getState: () => state, isStarted: () => timer !== null };
}

const defaultScheduler = createScheduler({ jobs: require('./registry') });

module.exports = {
  createScheduler,
  readState,
  DEFAULT_STATE_PATH,
  start: defaultScheduler.start,
  stop: defaultScheduler.stop,
  isStarted: defaultScheduler.isStarted,
  runManual: defaultScheduler.runManual,
  isRunning: defaultScheduler.isRunning,
};
