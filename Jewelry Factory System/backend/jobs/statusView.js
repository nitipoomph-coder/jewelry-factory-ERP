/**
 * Builds what the Auto Jobs page shows, from the job config, the saved state and the job code.
 * Pure function (no file or network access): the route passes everything in.
 */
const { thaiClock, parseTime, thaiToEpoch, addDays } = require('./thaiTime');
const { resolveRecipients } = require('./jobConfig');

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

function buildJobView({ id, job, jobCfg, allowedDomains, state, schedulerEnabled, nowMs }) {
  const now = thaiClock(new Date(nowMs));
  const scheduled = parseTime(jobCfg.time);
  const retryEvery = Number(jobCfg.retryEveryMinutes) > 0 ? Number(jobCfg.retryEveryMinutes) : 5;
  const giveUpAfter = Number(jobCfg.giveUpAfterMinutes) > 0 ? Number(jobCfg.giveUpAfterMinutes) : 120;
  const st = state.jobs[id] && state.jobs[id].date === now.date ? state.jobs[id] : null;

  let status;
  if (jobCfg.enabled === false) status = 'disabled';
  else if (st) status = st.status;
  else if (now.minutes < scheduled) status = 'waiting';
  else status = schedulerEnabled && now.minutes - scheduled <= giveUpAfter ? 'waiting' : 'missed';

  const todayRun = thaiToEpoch(now.date, scheduled);
  const tomorrowRun = thaiToEpoch(addDays(now.date, 1), scheduled);
  let nextAt = null;
  if (status === 'waiting') nextAt = todayRun;
  else if (status === 'retrying') nextAt = Math.max(nowMs, Date.parse(st.lastAttemptAt) + retryEvery * 60 * 1000);
  else if (status !== 'disabled' && status !== 'running') nextAt = tomorrowRun;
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
  else if (status === 'waiting') message = 'Waiting for the scheduled time';
  else message = (st && st.message) || '';

  return {
    id,
    label: job.label,
    time: jobCfg.time,
    enabled: jobCfg.enabled !== false,
    status,
    steps,
    attempts: st ? st.attempts || 0 : 0,
    nextAt: nextAt == null ? null : ISO(nextAt),
    price: st && st.data && typeof st.data.price === 'number' ? st.data.price : null,
    message,
    recipients: recipientRows(jobCfg, allowedDomains, st ? st.recipients : []),
  };
}

/**
 * @returns {{ schedulerEnabled: boolean, configError: string|null, jobs: object[], history: object[] }}
 */
function buildStatus({ config, configError, state, jobs, schedulerEnabled, nowMs = Date.now() }) {
  const history = [...state.history].reverse().slice(0, 100).map((h) => ({
    at: h.at, jobId: h.jobId, dateThai: h.date, status: h.status, message: h.message,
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
