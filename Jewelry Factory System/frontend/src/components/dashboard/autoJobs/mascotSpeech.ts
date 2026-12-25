import type { AutoJobTodayStatus, AutoJobView, AutoJobsStatus } from '../../../types/autoJobs';
import type { ClawdPose } from './clawdPoses';
import { POSE_BY_STATUS, hhmm, restsToday, roundStatus } from './jobStory';

/** A run that needs attention comes first in the sentence (most urgent first) */
const PROBLEM_PRIORITY: AutoJobTodayStatus[] = ['running', 'gave_up', 'retrying', 'missed'];

/** One run of today (one round of one turned-on job): one crab on the page */
export interface DayRun {
  key: string;
  /** Job name without the word Mail, e.g. "Silver Rate" */
  name: string;
  /** Run time, Thailand time, HH:MM */
  time: string;
  status: AutoJobTodayStatus;
  /** The run also saves a value to the database */
  saves: boolean;
  nextAt: string | null;
}

export interface MascotLine {
  pose: ClawdPose;
  /** Bold sentence: a problem if there is one, else what happens today */
  headline: string;
  /** Second line: how far the day is, and what comes next */
  detail: string;
  runs: DayRun[];
}

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Every run that will happen today, earliest first. Jobs that are turned off, or that do not work today, have no run. */
function dayRuns(jobs: AutoJobView[], now: number): DayRun[] {
  return jobs
    .filter(job => job.enabled && !restsToday(job, now))
    .flatMap(job => job.rounds.map(round => ({
      key: `${job.id}#${round.time}`,
      name: job.label.replace(/ Mail$/, ''),
      time: round.time,
      status: roundStatus(round),
      saves: job.savesToDb,
      nextAt: round.nextAt,
    })))
    .filter(run => run.status !== 'disabled' && run.status !== 'idle')
    .sort((a, b) => a.time.localeCompare(b.time) || a.name.localeCompare(b.name));
}

/** Sentence for a run that needs attention. Short, so it stays on one line and the page does not move. */
function problemText(run: DayRun): string {
  const who = `${run.name} ${run.time}`;
  switch (run.status) {
    case 'running': return `${who}: working on it now…`;
    case 'gave_up': return `${who}: I gave up. Open it to see why.`;
    case 'retrying': return run.nextAt ? `${who}: not done yet. I try again at ${hhmm(run.nextAt)}.` : `${who}: not done yet. I will try again soon.`;
    default: return `${who}: I did not run. Open it to see why.`;
  }
}

/** Clawd's words for the page: what is sent or saved today and how far it is. One crab per run. */
export function mascotLine({ jobs, schedulerEnabled, configError }: AutoJobsStatus, now: number): MascotLine {
  const runs = dayRuns(jobs, now);
  if (!schedulerEnabled) {
    return { pose: 'sleeping', headline: 'Zzz… The scheduler is off, so nothing is sent by itself.', detail: 'Run by Hand still works.', runs };
  }
  if (jobs.length === 0 && configError) return { pose: 'confused', headline: 'I cannot read my list of jobs, so I send nothing.', detail: '', runs };
  if (runs.length === 0) {
    const none = jobs.length === 0;
    const resting = jobs.some(job => job.enabled);
    return {
      pose: none ? 'shrug' : 'sleeping',
      headline: none ? 'I have no jobs to run. Add one in backend/config/autoJobs.json.' : resting ? 'I have nothing to send today. Each job works on its own days.' : 'No job is turned on, so I have nothing to send today.',
      detail: '',
      runs,
    };
  }

  const mails = runs.length;
  const saves = runs.filter(run => run.saves).length;
  const plan = `Today I send ${plural(mails, 'mail')}${saves ? ` and save ${plural(saves, 'rate')}` : ''}.`;
  const done = runs.filter(run => run.status === 'ok').length;
  const skipped = runs.filter(run => run.status === 'skipped').length;
  const next = runs.filter(run => run.status === 'waiting').sort((a, b) => (a.nextAt ?? '').localeCompare(b.nextAt ?? ''))[0];
  const progress = [done ? `${done} done` : '', skipped ? `${skipped} skipped` : ''].filter(Boolean).join(', ');
  const tail = next ? `Next: ${next.name} at ${next.time}.` : 'Nothing left for today.';
  const detail = `${progress ? `${progress}. ` : ''}${tail}`;

  const problem = PROBLEM_PRIORITY.map(status => runs.find(run => run.status === status)).find(Boolean);
  if (problem) {
    return { pose: POSE_BY_STATUS[problem.status], headline: problemText(problem), detail: `${plan} ${detail}`, runs };
  }
  const pose: ClawdPose = next ? 'waiting' : done ? 'happy' : 'shrug';
  return { pose, headline: plan, detail, runs };
}
