import type { MailPreview } from '../../../types/autoJobs';
import { fmtThaiTime } from './autoJobFormat';
import type { ClawdPose } from './clawdPoses';

/** How long Clawd keeps the pose of a result before it goes back to waiting */
export const MOOD_MS = 6000;

/** 'sent' = a mail went out, 'skipped' = the call worked but no mail went out, 'failed' = the reason is in the text */
export type TestTone = 'sent' | 'skipped' | 'failed';

export interface TestResult {
  tone: TestTone;
  text: string;
  /** When the answer came back, epoch ms */
  at: number;
  /** The address the question named */
  to: string;
}

/** Everything this visit knows about one mail. Each job has its own, so work on one mail never blocks another. */
export interface JobRun {
  /** checking = reads the saved test address again before the question */
  phase: 'idle' | 'checking' | 'sending';
  result: TestResult | null;
  /** No new test before this time, epoch ms; 0 = no wait */
  waitUntil: number;
  /** Something to know that is not a result: the wait was started elsewhere, or the address could not be read */
  notice: { text: string; failed: boolean } | null;
  previewing: boolean;
  preview: { mail: MailPreview; loadedAt: number } | null;
  /** Why the last Preview press brought no mail; none = this job has no preview, busy = it is being built already */
  previewProblem: { kind: 'none' | 'busy' | 'failed'; text: string } | null;
}

export const EMPTY_RUN: JobRun = { phase: 'idle', result: null, waitUntil: 0, notice: null, previewing: false, preview: null, previewProblem: null };

/** Whole seconds left before the next test of this mail (0 = it can go now). At most 60: the rule people know is one minute. */
export const waitSeconds = (run: JobRun, now: number): number => Math.min(60, Math.max(0, Math.ceil((run.waitUntil - now) / 1000)));

/** HH:MM in Thailand time */
export const clock = (at: number): string => fmtThaiTime(at).slice(0, 5);

export interface Mood {
  pose: ClawdPose;
  /** Color of the pose's marks and of the state word */
  color: string;
}

const QUIET = 'var(--color-text-tertiary)';
const BUSY = 'var(--color-info-600)';

export const TONE_META: Record<TestTone, Mood & { word: string }> = {
  sent: { word: 'Sent', pose: 'happy', color: 'var(--color-success-600)' },
  skipped: { word: 'No mail', pose: 'shrug', color: 'var(--color-warning-600)' },
  failed: { word: 'Failed', pose: 'failed', color: 'var(--color-danger-600)' },
};

/** What Clawd does for a mail right now, the most urgent thing first */
export function moodOf(run: JobRun, asking: boolean, now: number): Mood {
  if (run.phase === 'sending') return { pose: 'delivering', color: BUSY };
  if (asking || run.phase === 'checking') return { pose: 'offering', color: BUSY };
  if (run.previewing) return { pose: 'reading', color: BUSY };
  if (run.result && now - run.result.at < MOOD_MS) return TONE_META[run.result.tone];
  if (run.notice?.failed) return { pose: 'worried', color: 'var(--color-danger-600)' };
  if (waitSeconds(run, now) > 0) return { pose: 'timing', color: 'var(--color-warning-600)' };
  return { pose: 'waiting', color: QUIET };
}

/** The state of a mail in a few words, for its row in the list */
export function stateWords(run: JobRun, asking: boolean): { text: string; color: string } {
  if (run.phase === 'sending') return { text: 'Sending…', color: BUSY };
  if (asking) return { text: 'Send it?', color: BUSY };
  if (run.previewing) return { text: 'Building preview…', color: BUSY };
  if (run.result) return { text: `${TONE_META[run.result.tone].word} ${clock(run.result.at)}`, color: TONE_META[run.result.tone].color };
  return { text: 'Not tested yet', color: QUIET };
}
