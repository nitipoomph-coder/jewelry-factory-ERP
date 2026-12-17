import type { AutoJobTodayStatus, AutoJobView } from '../../../types/autoJobs';
import { fmtThaiDateTime, fmtThaiTime } from './autoJobFormat';
import type { ClawdPose } from './clawdPoses';

/** Which pose says each job status */
export const POSE_BY_STATUS: Record<AutoJobTodayStatus, ClawdPose> = {
  waiting: 'waiting',
  running: 'working',
  retrying: 'worried',
  ok: 'happy',
  skipped: 'shrug',
  gave_up: 'failed',
  disabled: 'sleeping',
  missed: 'confused',
};

/** The job that matters most right now drives the page mascot (most urgent first) */
const STATUS_PRIORITY: AutoJobTodayStatus[] = ['running', 'gave_up', 'retrying', 'missed', 'ok', 'waiting', 'skipped', 'disabled'];

export function leadJob(jobs: AutoJobView[]): AutoJobView | null {
  let best: AutoJobView | null = null;
  for (const job of jobs) {
    if (!best || STATUS_PRIORITY.indexOf(job.status) < STATUS_PRIORITY.indexOf(best.status)) best = job;
  }
  return best;
}

export interface MascotLine {
  pose: ClawdPose;
  /** What Clawd says: one sentence, first person, names the status */
  text: string;
}

/** Clawd's sentence for the page: scheduler state first, then the lead job's status. */
export function mascotLine(jobs: AutoJobView[], schedulerEnabled: boolean): MascotLine {
  if (!schedulerEnabled) {
    return { pose: 'sleeping', text: 'Zzz… The scheduler is off on this backend, so nothing is sent automatically.' };
  }
  const job = leadJob(jobs);
  if (!job) return { pose: 'shrug', text: 'I have no jobs to run. Add one in backend/config/autoJobs.json.' };

  const pose = POSE_BY_STATUS[job.status];
  const next = job.nextAt ? fmtThaiDateTime(job.nextAt) : null;
  switch (job.status) {
    case 'waiting':
      return { pose, text: `I am waiting for ${job.time}. Then I read the price and send the mail.` };
    case 'running':
      return { pose, text: 'Working on it now: reading the price and sending the mail…' };
    case 'retrying':
      return { pose, text: job.nextAt ? `Not done yet. I try again at ${fmtThaiTime(job.nextAt).slice(0, 5)}.` : 'Not done yet. I will try again soon.' };
    case 'ok':
      return {
        pose,
        text: `All done${job.price == null ? '' : `: silver ${job.price.toFixed(2)} USD/oz`}. ${next ? `See you ${next}.` : 'See you tomorrow.'}`,
      };
    case 'skipped':
      return { pose, text: `Nothing to send today. ${next ? `Back on ${next}.` : ''}`.trim() };
    case 'gave_up':
      return { pose, text: 'I could not send it today and stopped trying. The reason is in the line below.' };
    case 'disabled':
      return { pose, text: 'This job is turned off, so I am taking a nap.' };
    case 'missed':
      return { pose, text: `I did not run at ${job.time}. The backend may have been off then.` };
  }
}

/** Sentence for the Run now mini mascot while a manual run is in progress or just finished */
export function runMoodLabel(mood: 'idle' | 'working' | 'ok' | 'fail'): string {
  switch (mood) {
    case 'working': return 'On it…';
    case 'ok': return 'Done';
    case 'fail': return 'That did not work';
    default: return 'Ready when you are';
  }
}
