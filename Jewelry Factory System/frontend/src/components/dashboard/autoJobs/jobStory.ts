import { autoJobFacts } from '../../../config/autoJobFacts';
import type { AutoJobRoundView, AutoJobRunAction, AutoJobTodayStatus, AutoJobView } from '../../../types/autoJobs';
import { TODAY_STATUS_META, fmtThaiDay, fmtThaiTime, type StatusMeta } from './autoJobFormat';
import type { ClawdPose } from './clawdPoses';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const THAI_OFFSET = 7 * HOUR;

/** Which pose says each status */
export const POSE_BY_STATUS: Record<AutoJobTodayStatus, ClawdPose> = {
  waiting: 'waiting', running: 'working', retrying: 'worried', ok: 'happy', skipped: 'shrug', gave_up: 'failed', disabled: 'sleeping', missed: 'confused', idle: 'sleeping',
};

// ---- Words ----

const DAY_NAME = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', weekday: 'short' });
const DAY_MONTH = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short' });
const thaiDay = (at: number): number => Math.floor((at + THAI_OFFSET) / DAY);
/** Saturday or Sunday in Thailand */
const isWeekend = (at: number): boolean => [0, 6].includes(new Date(at + THAI_OFFSET).getUTCDay());

/** HH:MM in Thailand time */
export const hhmm = (at: string | number): string => fmtThaiTime(at).slice(0, 5);

/** "Mon 28 Dec" */
export const dayText = (at: string | number): string => `${DAY_NAME.format(new Date(at))} ${DAY_MONTH.format(new Date(at))}`;

/** Capital first letter */
export const sentence = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** "in 12 min", "in 3 h 05 min" */
function inText(ms: number): string {
  const minutes = Math.ceil(ms / 60_000);
  if (minutes <= 1) return 'in a minute';
  if (minutes < 60) return `in ${minutes} min`;
  return `in ${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`;
}

/** "today at 09:00, in 12 min", "tomorrow at 08:00", "Mon 28 Dec at 08:00", "in a minute" for a round whose time has come */
function whenText(at: number, now: number): string {
  if (at <= now) return 'in a minute';
  const days = thaiDay(at) - thaiDay(now);
  if (days === 0) return `today at ${hhmm(at)}, ${inText(at - now)}`;
  return `${days === 1 ? 'tomorrow' : dayText(at)} at ${hhmm(at)}`;
}

// ---- The messages of the backend ----

/**
 * A message is one line joined with " | ". Each part reads better on its own, with plain plurals ("13 addresses") and short days ("21 Dec").
 * Approve Date starts with the name of its round in Thai; the page shows the time of the round, so the name is left out.
 */
export const messageParts = (message: string): string[] => message
  .replace(/(^|: )[\u0E00-\u0E7F]+: /, '$1')
  .replace(/\b\d{4}-\d\d-\d\d\b/g, day => fmtThaiDay(day))
  .replace(/(\d[\d,]*) (\w+)\((e?s)\)/g, (_, n: string, word: string, many: string) => `${n} ${word}${n === '1' ? '' : many}`)
  .split(' | ').map(part => part.trim()).filter(Boolean);

export interface Press {
  user: string;
  time: string;
}

/** A round that a press by hand ended says so at the start of its message (recordManualRun in backend/jobs/scheduler.js) */
export function splitPress(message: string): { press: Press | null; rest: string } {
  const [, user, time, rest] = /^Run now ".+?" by (.+?) at (\d\d:\d\d): (.*)$/.exec(message) ?? [];
  return rest === undefined ? { press: null, rest: message } : { press: { user, time }, rest };
}

/** The answer to a press as sentences. The backend also says that the schedule will not run again today, but a later round still does, so that part is in the page's own words. */
export const answerText = (message: string): string => messageParts(message)
  .map(part => part.replace(/^Today's (\d\d:\d\d) round is marked done.*$/, 'It counts as the $1 round').replace(/\.$/, ''))
  .map(part => `${sentence(part)}.`).join(' ');

// ---- One round ----

/** The status in the words of the page: a round that "gave up" without one try never ran, because the backend was off */
export const roundStatus = (round: AutoJobRoundView): AutoJobTodayStatus => (round.status === 'gave_up' && !round.attempts ? 'missed' : round.status);

/** Done by a press of Save to Database: the rate is saved and no mail went out */
const savedOnly = (round: AutoJobRoundView): boolean => round.status === 'ok' && round.steps.some(s => s.key === 'send' && s.state === 'skipped');

/** The state of a round in the sheet. Nothing waits while the scheduler is off. */
export function roundMeta(round: AutoJobRoundView, schedulerEnabled: boolean): StatusMeta {
  if (savedOnly(round)) return { label: 'Saved, no mail', color: TODAY_STATUS_META.ok.color };
  if (round.status === 'waiting' && !schedulerEnabled) return { label: 'Off', color: TODAY_STATUS_META.idle.color };
  return TODAY_STATUS_META[roundStatus(round)];
}

/** A round that went out although one of its steps failed, for example the mail is sent but the rate is not saved */
const failedStep = (round: AutoJobRoundView) => (round.status === 'ok' ? round.steps.find(s => s.state === 'failed') : undefined);

// ---- The day of one mail ----

/** Saturday or Sunday for a mail that rests then, unless a round did something all the same */
export const restsToday = (job: AutoJobView, now: number): boolean =>
  !!autoJobFacts(job.id).weekdaysOnly && isWeekend(now) && job.rounds.every(r => ['waiting', 'skipped', 'missed', 'idle'].includes(roundStatus(r)));

/** Is there a round to look at today */
export const hasRoundToday = (job: AutoJobView, now: number): boolean => job.enabled && !restsToday(job, now) && job.rounds.some(r => r.status !== 'idle');

/** The next time a mail goes out by itself: the earliest round, and never a Saturday or Sunday for a mail that rests then */
function nextMailAt(job: AutoJobView): number | null {
  const times = job.rounds.filter(r => r.nextAt && r.status !== 'retrying').map(r => Date.parse(r.nextAt as string));
  if (!times.length) return null;
  let at = Math.min(...times);
  if (autoJobFacts(job.id).weekdaysOnly) while (isWeekend(at)) at += DAY;
  return at;
}

/** Everything the page knows about the day besides the job itself */
export interface JobDay {
  /** Current time (epoch ms), ticked by the page */
  now: number;
  schedulerEnabled: boolean;
  /** When this mail was sent by hand on this page (epoch ms). Only used for a mail whose press leaves no trace in the status (no pressEndsRound). */
  sentAt?: number;
}

/** "18:40" when the mail was sent by hand today and the status does not know it */
const sentByHand = (job: AutoJobView, { now, sentAt }: JobDay): string | null =>
  (sentAt && !autoJobFacts(job.id).pressEndsRound && thaiDay(sentAt) === thaiDay(now) ? hhmm(sentAt) : null);

export interface JobStory {
  /** The state in a few words, with the round's time when it is about one round only */
  word: string;
  /** The same in at most two words, for the Routines list */
  short: string;
  status: AutoJobTodayStatus;
  color: string;
  pose: ClawdPose;
  /** What it means and what comes next */
  text: string;
  /** Something stopped and nothing made up for it: the page points to Run by Hand. A round that tries again by itself is no reason to press. */
  trouble: boolean;
  /** The mail went out, but one of its steps failed: a warning, not the icon of a round that tries again */
  partly?: boolean;
}

/** What another round does, one short sentence. `takes` = it also takes the orders of the round that failed. */
function clause(round: AutoJobRoundView, schedulerEnabled: boolean, takes: string): string {
  const who = `The ${round.time} round`;
  if (savedOnly(round)) return `${who} only saved the rate.`;
  switch (roundStatus(round)) {
    case 'ok': return `${who} went out.`;
    case 'running': return `${who} is working now.`;
    case 'retrying': return round.nextAt ? `${who} tries again at ${hhmm(round.nextAt)}${takes}.` : `${who} is not out yet.`;
    case 'gave_up': return `${who} failed.`;
    case 'missed': return `${who} did not run.`;
    case 'waiting': return schedulerEnabled ? `${who} is still to come${takes}.` : `${who} will not run, the scheduler is off.`;
    case 'skipped': return `${who} had nothing to send.`;
    default: return '';
  }
}

const triesText = (n: number): string => `${n} ${n === 1 ? 'try' : 'tries'}`;

/** The state of a mail today from ALL its rounds, the worst first, so a later good round never hides an earlier failure */
export function jobStory(job: AutoJobView, day: JobDay): JobStory {
  const { rounds } = job;
  const { now, schedulerEnabled } = day;
  const next = nextMailAt(job);
  const nextText = !schedulerEnabled ? 'The scheduler is off, so nothing is sent by itself.' : next == null ? '' : `Next mail: ${whenText(next, now)}.`;
  const hand = sentByHand(job, day);
  const handText = hand ? `You sent it by hand at ${hand}.` : '';
  const make = (status: AutoJobTodayStatus, word: string, text: string, more: Partial<JobStory> = {}): JobStory => ({
    word, short: TODAY_STATUS_META[status].label, status, text: text.replace(/\s+/g, ' ').trim(), trouble: false, color: TODAY_STATUS_META[status].color, pose: POSE_BY_STATUS[status], ...more,
  });
  const find = (status: AutoJobTodayStatus) => rounds.find(r => roundStatus(r) === status);
  const about = (round: AutoJobRoundView, word: string) => (rounds.length > 1 ? `${round.time} ${word}` : sentence(word));
  // Every Approve Date mail takes all the orders no mail has carried yet, so a later round makes up for one that failed
  const takes = job.id === 'approveDate' ? ' and takes its orders too' : '';
  const others = (round: AutoJobRoundView) => rounds.filter(r => r !== round).map(r => clause(r, schedulerEnabled, rounds.indexOf(r) > rounds.indexOf(round) ? takes : '')).join(' ');
  const both = rounds.length === 2 ? 'Both rounds' : 'Every round';
  const allAre = (status: AutoJobTodayStatus) => rounds.length > 1 && rounds.every(r => roundStatus(r) === status);
  // After a round that stopped: what the other rounds do, and the next mail when none of them is still to come
  const after = (round: AutoJobRoundView) => `${handText} ${others(round)} ${rounds.some(r => ['waiting', 'retrying', 'running'].includes(roundStatus(r))) ? '' : nextText}`;
  const needsHand = (round: AutoJobRoundView) => !hand && !find('running') && !rounds.slice(rounds.indexOf(round) + 1).some(r => r.status === 'ok' && !failedStep(r));

  if (!job.enabled) return make('disabled', 'Turned off', 'It is turned off in config/autoJobs.json, so it sends nothing.', { short: 'Turned off' });
  if (restsToday(job, now)) return make('idle', 'Not today', `It rests on Saturday and Sunday. ${nextText}`);

  const gaveUp = find('gave_up');
  if (gaveUp && allAre('gave_up')) return make('gave_up', 'Failed', `${both} stopped, so no mail went out today. ${nextText}`, { trouble: true });
  if (gaveUp) return make('gave_up', about(gaveUp, 'failed'), `It stopped after ${triesText(gaveUp.attempts)}. ${after(gaveUp)}`, { short: about(gaveUp, 'failed'), trouble: needsHand(gaveUp) });
  const missed = find('missed');
  if (missed) {
    const all = allAre('missed');
    const why = schedulerEnabled ? `The backend or the scheduler was off at ${all ? 'those times, so no mail went out today' : 'that time'}. ${all ? nextText : after(missed)}` : `${nextText} ${all ? '' : others(missed)}`;
    return make('missed', all ? 'Did not run' : about(missed, 'did not run'), `${why}`, { short: all ? 'Not run' : about(missed, 'not run'), trouble: needsHand(missed) });
  }
  const partly = rounds.find(failedStep);
  if (partly) return make('retrying', about(partly, 'sent, one step failed'), `The mail went out, but “${failedStep(partly)?.label}” did not work. ${others(partly)}`, { short: 'Step failed', pose: 'worried', partly: true, trouble: needsHand(partly) });
  const retrying = find('retrying');
  if (retrying) {
    const then = !schedulerEnabled ? 'The scheduler is off, so it does not try again.' : `It tries again${retrying.nextAt ? ` at ${hhmm(retrying.nextAt)}` : ''} by itself.`;
    return make('retrying', about(retrying, 'not out yet'), `${sentence(triesText(retrying.attempts))} so far. ${then} ${handText} ${others(retrying)}`, { trouble: !schedulerEnabled && needsHand(retrying) });
  }
  const running = find('running');
  if (running) return make('running', about(running, 'working now'), `${running.steps.find(s => s.state === 'active')?.label ?? 'Working'}… ${others(running)}`);

  const done = rounds.filter(r => r.status === 'ok');
  const sent = done.filter(r => !savedOnly(r));
  const waiting = rounds.filter(r => ['waiting', 'disabled'].includes(r.status)); // "disabled" on a mail that is on = the scheduler is off (sample preview)
  if (done.length && !sent.length) return make('ok', waiting.length ? `${done.at(-1)?.time} saved, no mail` : 'Saved, no mail', `Only the rate was saved, by hand. ${nextText}`, { short: 'Saved' });
  if (sent.length && waiting.length) return make('ok', `${sent.map(r => r.time).join(', ')} sent`, nextText, { short: `${sent.at(-1)?.time} sent` });
  if (sent.length) {
    const all = sent.length === rounds.length ? (rounds.length === 1 ? '' : `${both} went out today.`) : rounds.map(r => clause(r, schedulerEnabled, '')).join(' ');
    return make('ok', 'Sent', `${all} ${nextText}`);
  }
  if (waiting.length) return schedulerEnabled ? make('waiting', 'Waiting', `${handText} ${nextText}`) : make('waiting', 'Scheduler off', `${handText} ${nextText}`, { short: 'Off', color: TODAY_STATUS_META.idle.color, pose: 'sleeping' });
  const skipped = find('skipped');
  if (skipped) return make('skipped', 'No mail today', `${answerText(skipped.message)} ${handText} ${nextText}`);
  return make('idle', 'Not today', `${answerText(rounds[0]?.message ?? '')} ${handText} ${nextText}`);
}

/**
 * What a press does to the schedule, written in the question before it. A mail whose press ends the round (pressEndsRound) follows recordManualRun
 * in backend/jobs/scheduler.js: the press counts as the latest round whose time has come, unless that round is done. The other mails keep their round.
 */
export function pressEffect(job: AutoJobView, action: AutoJobRunAction, day: JobDay): string {
  const { now, schedulerEnabled } = day;
  const { rounds } = job;
  const due = rounds.filter(r => r.time <= hhmm(now)).at(-1);
  const resting = !hasRoundToday(job, now);
  if (autoJobFacts(job.id).pressEndsRound) {
    if (resting) return '';
    if (!due) return schedulerEnabled ? `The ${rounds[0].time} round still runs${job.id === 'approveDate' ? ', with the orders approved after this mail' : ''}.` : '';
    if (due.status === 'ok') return `The ${due.time} round is already done, so this is an extra one.`;
    if (due.status === 'skipped') return '';
    return `It counts as the ${due.time} round, which then does not run again${action === 'mail' && job.savesToDb ? ' and saves no rate' : action === 'save' ? ' and sends no mail' : ''}.`;
  }
  const hand = sentByHand(job, day);
  if (hand) return `You already sent it by hand at ${hand}, so they get it again.`;
  if (due?.status === 'ok') return `Today's mail went out at ${due.time}, so they get it twice.`;
  const coming = schedulerEnabled && !resting && rounds.find(r => ['waiting', 'retrying'].includes(r.status));
  if (coming) return `The ${coming.time} round still ${coming.status === 'retrying' ? 'tries again' : 'runs'}, so they get it twice today.`;
  return resting ? 'The schedule stays as it is.' : 'No round sends it again today.';
}
