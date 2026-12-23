import type { AutoJobRoundView } from '../../../types/autoJobs';

/** Are the silver Run now buttons (Send mail, Save to database, Save and send mail) locked, and the line that says why. */
export interface SilverManualLock {
  locked: boolean;
  reason: string;
}

// A round in one of these states needs a person: the buttons open
const TROUBLE: Partial<Record<AutoJobRoundView['status'], string>> = {
  retrying: 'failed and is trying again',
  gave_up: 'gave up',
  missed: 'did not run',
};

/**
 * The scheduled rounds (08:00, 09:00) work by themselves, so the three run buttons stay locked (owner, 2026-12-23).
 * They open as soon as a round of today has trouble: it failed once and is retrying, it gave up, it did not run
 * (backend off or scheduler off), or it is done but one of its steps failed (for example the mail went out but the save failed).
 * The page also has an Unlock link for a press on a normal day (SilverRateManualRun).
 */
export function silverManualLock(rounds: AutoJobRoundView[]): SilverManualLock {
  for (const round of rounds) {
    const trouble = TROUBLE[round.status];
    if (trouble) return { locked: false, reason: `Open: the ${round.time} round ${trouble}.` };
    if (round.status === 'ok' && round.steps.some(step => step.state === 'failed')) {
      return { locked: false, reason: `Open: a step of the ${round.time} round failed.` };
    }
  }
  return { locked: true, reason: 'Locked: the scheduled rounds work by themselves. The buttons open when a round fails.' };
}
