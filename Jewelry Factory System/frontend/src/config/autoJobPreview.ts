import type {
  AutoJobHistoryItem,
  AutoJobRecipient,
  AutoJobStep,
  AutoJobStepState,
  AutoJobTodayStatus,
  AutoJobsStatus,
  AutoJobView,
  SalesTargetSummary,
} from '../types/autoJobs';

/**
 * Sample data for the Auto Jobs page preview (the live status API is a later step).
 * Each scenario is one state the silver rate job can be in on a day.
 */
export type PreviewScenario = 'waiting' | 'running' | 'retrying' | 'sent' | 'gave_up' | 'weekend' | 'missed' | 'off';

export const PREVIEW_SCENARIOS: { value: PreviewScenario; label: string }[] = [
  { value: 'waiting', label: 'Waiting' },
  { value: 'running', label: 'Running' },
  { value: 'retrying', label: 'Retrying' },
  { value: 'sent', label: 'Sent' },
  { value: 'gave_up', label: 'Failed' },
  { value: 'weekend', label: 'Weekend' },
  { value: 'missed', label: 'Not run' },
  { value: 'off', label: 'Scheduler off' },
];

/** Steps the preview "Running" scenario walks through (index of the active step) */
export const RUNNING_ACTIVE_STEPS = [1, 2, 3] as const;

const STEP_LABELS: Pick<AutoJobStep, 'key' | 'label'>[] = [
  { key: 'scheduled', label: 'Scheduled time' },
  { key: 'price', label: 'Read Kitco price' },
  { key: 'send', label: 'Send mail' },
  { key: 'accepted', label: 'Mail server accepted' },
];

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const THAI_OFFSET = 7 * 60 * MINUTE;

/** Most recent 08:00 Thailand time at or before `now` (as epoch ms). */
function lastScheduled(now: number, hour = 8): number {
  const thai = now + THAI_OFFSET;
  const dayStart = Math.floor(thai / DAY) * DAY;
  let at = dayStart + hour * 60 * MINUTE;
  if (at > thai) at -= DAY;
  return at - THAI_OFFSET;
}

function thaiDate(epoch: number): string {
  return new Date(epoch + THAI_OFFSET).toISOString().slice(0, 10);
}

function buildSteps(states: AutoJobStepState[], times: (number | null)[], labels: Pick<AutoJobStep, 'key' | 'label'>[] = STEP_LABELS): AutoJobStep[] {
  return labels.map((s, i) => ({ ...s, state: states[i], at: times[i] == null ? null : new Date(times[i] as number).toISOString() }));
}

const RECIPIENT_ADDRESSES: { address: string; field: AutoJobRecipient['field'] }[] = [
  { address: 'itprogram@clljewelry.com', field: 'to' },
  { address: 'itsupport@clljewelry.com', field: 'cc' },
  { address: 'itprogram3@clljewelry.com', field: 'bcc' },
];

function recipients(result: AutoJobRecipient['result']): AutoJobRecipient[] {
  return RECIPIENT_ADDRESSES.map(r => ({ ...r, result }));
}

interface ScenarioParts {
  status: AutoJobTodayStatus;
  states: AutoJobStepState[];
  times: (number | null)[];
  attempts: number;
  nextAt: number | null;
  price: number | null;
  message: string;
  recipients: AutoJobRecipient[];
}

function scenarioParts(scenario: PreviewScenario, now: number, activeStep: number): ScenarioParts {
  const at = lastScheduled(now);
  const next = at + DAY;
  switch (scenario) {
    case 'waiting':
      return {
        status: 'waiting', states: ['active', 'pending', 'pending', 'pending'], times: [null, null, null, null],
        attempts: 0, nextAt: next, price: null, message: 'Waiting for the scheduled time', recipients: recipients('not_sent'),
      };
    case 'running': {
      const states: AutoJobStepState[] = ['done', 'pending', 'pending', 'pending'];
      for (let i = 1; i < 4; i++) states[i] = i < activeStep ? 'done' : i === activeStep ? 'active' : 'pending';
      const times = [at, activeStep > 1 ? at + 2000 : null, activeStep > 2 ? at + 4000 : null, null];
      return {
        status: 'running', states, times, attempts: 1, nextAt: null,
        price: activeStep > 1 ? 41.97 : null,
        message: activeStep === 1 ? 'Reading the Kitco price' : activeStep === 2 ? 'Sending the mail' : 'Waiting for the mail server answer',
        recipients: recipients('not_sent'),
      };
    }
    case 'retrying':
      return {
        status: 'retrying', states: ['done', 'failed', 'pending', 'pending'], times: [at, at + 20 * MINUTE, null, null],
        attempts: 4, nextAt: now + 3 * MINUTE + 20000, price: null,
        message: 'No Kitco price for 08:00 Thai yet (hour not published?)', recipients: recipients('not_sent'),
      };
    case 'sent':
      return {
        status: 'ok', states: ['done', 'done', 'done', 'done'], times: [at, at + 1500, at + 3000, at + 3400],
        attempts: 1, nextAt: next, price: 41.97, message: 'Silver 41.97 USD/Oz sent to 3 address(es)', recipients: recipients('accepted'),
      };
    case 'gave_up':
      return {
        status: 'gave_up', states: ['done', 'done', 'failed', 'pending'], times: [at, at + 1500, at + 120 * MINUTE, null],
        attempts: 25, nextAt: next, price: 41.97,
        message: 'Gave up after 25 attempt(s): Mail server refused the connection', recipients: recipients('not_sent'),
      };
    case 'weekend':
      return {
        status: 'skipped', states: ['skipped', 'skipped', 'skipped', 'skipped'], times: [null, null, null, null],
        attempts: 0, nextAt: next, price: null, message: 'Weekend, Kitco market closed', recipients: recipients('not_sent'),
      };
    case 'missed':
      return {
        status: 'missed', states: ['active', 'pending', 'pending', 'pending'], times: [null, null, null, null],
        attempts: 0, nextAt: next, price: null, message: 'The 08:00 run did not start (backend was off?)', recipients: recipients('not_sent'),
      };
    case 'off':
      return {
        status: 'disabled', states: ['pending', 'pending', 'pending', 'pending'], times: [null, null, null, null],
        attempts: 0, nextAt: null, price: null, message: 'The scheduler is off on this backend', recipients: recipients('not_sent'),
      };
  }
}

function historyRows(now: number): AutoJobHistoryItem[] {
  const base = lastScheduled(now);
  const messages: Record<AutoJobHistoryItem['status'], string> = {
    ok: 'Silver 41.97 USD/Oz sent to 3 address(es)',
    skipped: 'Weekend, Kitco market closed',
    retrying: 'No Kitco price for 08:00 Thai yet (hour not published?)',
    gave_up: 'Gave up after 25 attempt(s)',
  };
  const rows: AutoJobHistoryItem[] = [];
  for (let i = 1; i <= 9; i++) {
    const day = base - i * DAY;
    const weekday = new Date(day + THAI_OFFSET).getUTCDay();
    const weekend = weekday === 0 || weekday === 6;
    const date = thaiDate(day);
    if (weekend) {
      rows.push({ at: new Date(day + 3000).toISOString(), jobId: 'silverRate', dateThai: date, round: null, status: 'skipped', message: messages.skipped });
      continue;
    }
    rows.push({ at: new Date(day + 3000 + (i === 5 ? 10 * MINUTE : 0)).toISOString(), jobId: 'silverRate', dateThai: date, round: null, status: 'ok', message: messages.ok });
    // One weekday needed a retry before it worked
    if (i === 5) rows.push({ at: new Date(day + 5 * MINUTE).toISOString(), jobId: 'silverRate', dateThai: date, round: null, status: 'retrying', message: messages.retrying });
  }
  return rows.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

// ---- Sales Target job (every Friday 18:00): the same scenarios, with sample figures ----

const SALES_STEP_LABELS: Pick<AutoJobStep, 'key' | 'label'>[] = [
  { key: 'scheduled', label: 'Scheduled time' },
  { key: 'read', label: 'Read sales' },
  { key: 'send', label: 'Send mail' },
  { key: 'accepted', label: 'Mail server accepted' },
];

const SALES_SENT_MESSAGE = 'Achieved 1,223,513.08 $ of 1,500,000.00 $ (82 %), sent to 3 address(es)';

/** First 18:00 Friday run (Thailand time) that is still ahead of `now` */
function nextFridayRun(now: number): number {
  let at = lastScheduled(now, 18);
  while (at <= now || new Date(at + THAI_OFFSET).getUTCDay() !== 5) at += DAY;
  return at;
}

function salesSample(at: number): SalesTargetSummary {
  return { month: thaiDate(at).slice(0, 7), target: 1500000, achieved: 1223513.08, remaining: 276486.92, percent: 82, from: `${thaiDate(at).slice(0, 7)}-01`, to: thaiDate(at) };
}

function salesTargetJob(scenario: PreviewScenario, now: number, activeStep: number): AutoJobView {
  const p = scenarioParts(scenario, now, activeStep);
  const shift = lastScheduled(now, 18) - lastScheduled(now);
  const at = lastScheduled(now, 18);
  const times = p.times.map(t => (t == null ? null : t + shift));
  const idle = scenario === 'weekend'; // a day that is not a Friday: the job is not woken, so no skipped run
  const nextAt = p.status === 'retrying' ? p.nextAt : p.nextAt == null ? null : nextFridayRun(now);
  const messages: Record<PreviewScenario, string> = {
    waiting: 'Waiting for the scheduled time',
    running: activeStep === 1 ? 'Reading the sales of the month' : activeStep === 2 ? 'Sending the mail' : 'Waiting for the mail server answer',
    retrying: 'The database is busy right now. Please try again in a moment.',
    sent: SALES_SENT_MESSAGE,
    gave_up: 'Gave up after 25 attempt(s): Mail server refused the connection',
    weekend: 'Runs on Fridays only',
    missed: 'The 18:00 run did not start (backend was off?)',
    off: 'The scheduler is off on this backend',
  };
  const steps = buildSteps(idle ? ['pending', 'pending', 'pending', 'pending'] : p.states, times, SALES_STEP_LABELS);
  const sales = p.status === 'ok' ? salesSample(at) : null;
  const job: AutoJobView = {
    id: 'salesTarget',
    label: 'Sales Target Mail',
    time: '18:00',
    times: ['18:00'],
    enabled: true,
    savesToDb: false,
    status: idle ? 'idle' : p.status,
    steps,
    attempts: p.attempts,
    nextAt: nextAt == null ? null : new Date(nextAt).toISOString(),
    price: null,
    message: messages[scenario],
    recipients: p.recipients,
    rounds: [],
  };
  job.rounds = [{ time: job.time, status: job.status, steps, attempts: job.attempts, nextAt: job.nextAt, price: null, summary: null, sales, message: job.message, recipients: job.recipients }];
  return job;
}

function salesHistoryRows(now: number): AutoJobHistoryItem[] {
  const base = lastScheduled(now, 18);
  const rows: AutoJobHistoryItem[] = [];
  for (let i = 1; i <= 9; i++) {
    const day = base - i * DAY;
    if (new Date(day + THAI_OFFSET).getUTCDay() !== 5) continue; // the job is only woken on Fridays, so other days leave no row
    rows.push({
      at: new Date(day + 3000).toISOString(), jobId: 'salesTarget', dateThai: thaiDate(day), round: null,
      status: 'ok', message: SALES_SENT_MESSAGE,
    });
  }
  return rows;
}

export function buildPreviewStatus(scenario: PreviewScenario, now: number, activeStep = 1): AutoJobsStatus {
  const p = scenarioParts(scenario, now, activeStep);
  const job: AutoJobView = {
    id: 'silverRate',
    label: 'Silver Rate Mail',
    time: '08:00',
    times: ['08:00'],
    enabled: true,
    savesToDb: true,
    status: p.status,
    steps: buildSteps(p.states, p.times),
    attempts: p.attempts,
    nextAt: p.nextAt == null ? null : new Date(p.nextAt).toISOString(),
    price: p.price,
    message: p.message,
    recipients: p.recipients,
    rounds: [],
  };
  job.rounds = [{ time: job.time, status: job.status, steps: job.steps, attempts: job.attempts, nextAt: job.nextAt, price: job.price, summary: null, message: job.message, recipients: job.recipients }];
  const history = [...historyRows(now), ...salesHistoryRows(now)].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return { schedulerEnabled: scenario !== 'off', configError: null, jobs: [job, salesTargetJob(scenario, now, activeStep)], history };
}
