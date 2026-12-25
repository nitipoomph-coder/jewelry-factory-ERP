import type { AutoJobRoundView } from '../../../types/autoJobs';
import { roundStatus } from './jobStory';

// A round in one of these states needs a person: the buttons open
const TROUBLE: Partial<Record<AutoJobRoundView['status'], string>> = {
  retrying: 'failed and tries again',
  gave_up: 'failed',
  missed: 'did not run',
};

/**
 * Why the silver Run now buttons (Send Mail, Save to Database, Save and Send Mail) are open; null = they are locked.
 * The scheduled rounds (08:00, 09:00) work by themselves, so the three buttons stay locked (owner, 2026-12-23).
 * They open as soon as a round of today has trouble: it failed once and tries again, it gave up, it did not run
 * (backend off or scheduler off), or it is done but one of its steps failed (for example the mail went out but the save failed).
 * The tab also has an Unlock button for a press on a normal day (SilverHandRun).
 */
export function silverOpenReason(rounds: AutoJobRoundView[]): string | null {
  for (const round of rounds) {
    const trouble = TROUBLE[roundStatus(round)];
    if (trouble) return `Open: the ${round.time} round ${trouble}.`;
    if (round.status === 'ok' && round.steps.some(step => step.state === 'failed')) return `Open: a step of the ${round.time} round failed.`;
  }
  return null;
}
