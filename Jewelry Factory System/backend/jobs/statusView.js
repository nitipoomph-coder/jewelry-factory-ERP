/**
 * Builds what the Auto Jobs page shows, from the job config, the saved state and the job code.
 * Pure function (no file or network access): the route passes everything in.
 */
const { thaiClock, parseTime, thaiToEpoch, addDays } = require('./thaiTime');
const { resolveRecipients, jobSlots, retrySettings } = require('./jobConfig');
const { hasRunDays, isRunDay, nextRunDay, runDaysLabel } = require('./runDays');

const ISO = (ms) => new Date(ms).toISOString();

function recipientRows(jobCfg, allowedDomains, results) {
  let lists;
  try {
    lists = resolveRecipients(jobCfg, allowedDomains);
  } catch {
    lists = { to: [], cc: [], bcc: [] }; // invalid addresses are reported through configError, not shown as recipients
  }
  const answers = new Map((results || []).map((r) => [`${r.field}:${r.address}`, r.result]));
  return ['to', 'cc', 'bcc'].flatMap((field) =>
    lists[field].map((address) => ({ address, field, result: answers.get(`${field}:${address}`) || 'not_sent' })));
}

/** One run of a job today (one slot): status, steps, next run, mail server answers. */
function buildRoundView({ id, job, jobCfg, slot, allowedDomains, state, schedulerEnabled, nowMs }) {
  const now = thaiClock(new Date(nowMs));
  const scheduled = parseTime(slot.time);
  const { retryEvery, giveUpAfter } = retrySettings(jobCfg);
  const st = state.jobs[slot.key] && state.jobs[slot.key].date === now.date ? state.jobs[slot.key] : null;

  let status;
  if (jobCfg.enabled === false) status = 'disabled';
  else if (!isRunDay(job, now.date)) status = 'idle'; // not a run day of this job (runDays.js): nothing to wait for today
  else if (st) status = st.status;
  else if (now.minutes < scheduled) status = 'waiting';
  else status = schedulerEnabled && now.minutes - scheduled <= giveUpAfter ? 'waiting' : 'missed';

  const todayRun = thaiToEpoch(now.date, scheduled);
  // The next day the job works: tomorrow, or for a job with runDays / runDates (Fridays, the 1st of each month) its next run day
  const nextDay = hasRunDays(job) ? nextRunDay(job, now.date) : addDays(now.date, 1);
  const nextDayRun = nextDay ? thaiToEpoch(nextDay, scheduled) : null;
  let nextAt = null;
  if (status === 'idle') nextAt = nextDayRun;
  else if (status === 'waiting') nextAt = todayRun;
  else if (status === 'retrying') nextAt = Math.max(nowMs, Date.parse(st.lastAttemptAt) + retryEvery * 60 * 1000);
  else if (status !== 'disabled' && status !== 'running') nextAt = nextDayRun;
  if (!schedulerEnabled && status !== 'waiting') nextAt = null; // nothing will run while the scheduler is off

  const stepState = (key) => (st && st.steps && st.steps[key]) || { state: 'pending', at: null };
  const allSkipped = status === 'skipped';
  const scheduledStep = {
    key: 'scheduled',
    label: 'Scheduled time',
    state: allSkipped ? 'skipped' : st && st.startedAt ? 'done' : status === 'waiting' ? 'active' : 'pending',
    at: st && st.startedAt && !allSkipped ? st.startedAt : null,
  };
  const steps = [
    scheduledStep,
    ...job.steps.map((s) => ({ key: s.key, label: s.label, state: allSkipped ? 'skipped' : stepState(s.key).state, at: stepState(s.key).at })),
  ];

  let message;
  if (status === 'disabled') message = 'Turned off in config/autoJobs.json';
  else if (status === 'missed') message = schedulerEnabled ? 'Not run today' : 'The scheduler is off, nothing is sent';
  else if (status === 'idle') message = `Runs on ${runDaysLabel(job)} only`;
  else if (status === 'waiting') message = 'Waiting for the scheduled time';
  else message = (st && st.message) || '';

  const data = st && st.data ? st.data : {};
  return {
    time: slot.time,
    status,
    steps,
    attempts: st ? st.attempts || 0 : 0,
    nextAt: nextAt == null ? null : ISO(nextAt),
    price: typeof data.price === 'number' ? data.price : null,
    /** What the round sent (orders, totals, first day looked at), for jobs that report it; null otherwise */
    summary: data.summary || null,
    /** Figures of a Sales Target round (target, achieved, amount to achieve, percent, period); null for other jobs */
    sales: data.sales || null,
    message,
    recipients: recipientRows(jobCfg, allowedDomains, st ? st.recipients : []),
  };
}

// The round the page shows first: one that is working, else the next waiting one, else the last one of the day
function focusRound(rounds) {
  return rounds.find((r) => r.status === 'running')
    || rounds.find((r) => r.status === 'retrying')
    || rounds.find((r) => r.status === 'waiting')
    || rounds[rounds.length - 1];
}

function buildJobView({ id, job, jobCfg, allowedDomains, state, schedulerEnabled, nowMs }) {
  const slots = jobSlots(id, jobCfg);
  const rounds = slots.map((slot) => buildRoundView({ id, job, jobCfg, slot, allowedDomains, state, schedulerEnabled, nowMs }));
  const focus = focusRound(rounds);
  return {
    id,
    label: job.label,
    /** First run time (kept for jobs with one daily time) and every run time of the day */
    time: slots[0].time,
    times: slots.map((slot) => slot.time),
    enabled: jobCfg.enabled !== false,
    /** The run also saves a value to the database (jobs.<id>.dbWrite.enabled is true). Only the flag, no host or login. */
    savesToDb: Boolean(jobCfg.dbWrite && jobCfg.dbWrite.enabled === true),
    status: focus.status,
    steps: focus.steps,
    attempts: focus.attempts,
    nextAt: focus.nextAt,
    price: focus.price,
    message: focus.message,
    recipients: focus.recipients,
    /** One entry per run of the day; a job with one time has one entry */
    rounds,
  };
}

/**
 * @returns {{ schedulerEnabled: boolean, configError: string|null, jobs: object[], history: object[] }}
 */
function buildStatus({ config, configError, state, jobs, schedulerEnabled, nowMs = Date.now() }) {
  const history = [...state.history].reverse().slice(0, 100).map((h) => ({
    at: h.at, jobId: h.jobId, dateThai: h.date, round: h.round || null, status: h.status, message: h.message,
  }));
  if (!config) return { schedulerEnabled, configError, jobs: [], history };

  const views = [];
  for (const [id, jobCfg] of Object.entries(config.jobs)) {
    const job = jobs[id];
    if (!job || !jobCfg) continue;
    try {
      views.push(buildJobView({ id, job, jobCfg, allowedDomains: config.allowedDomains, state, schedulerEnabled, nowMs }));
    } catch (err) {
      configError = configError || `${id}: ${err.message}`;
    }
  }
  return { schedulerEnabled, configError: configError || null, jobs: views, history };
}

module.exports = { buildStatus };
