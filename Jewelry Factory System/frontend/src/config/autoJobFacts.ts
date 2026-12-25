/**
 * What the Auto Jobs page knows about each mail and the status API does not say. Keyed by job id. A mail without an entry still works on the
 * page and only says less, so a new job needs nothing here. The rules are the backend's (backend/jobs/<name>Job.js): change a line when a rule changes.
 */
export interface AutoJobFacts {
  /** The days it sends, written before its times in the Routines list */
  days?: string;
  /** It rests on Saturday and Sunday. That rule is inside its run, so the status still names the next calendar day. */
  weekdaysOnly?: boolean;
  /** A press under Run by Hand counts as the round of that time (manualRunEndsRound in its job file). Without it the round still runs, so the readers can get the mail twice. */
  pressEndsRound?: boolean;
  /** Its readers are set per sales group in the config, so the status lists none */
  readersPerGroup?: boolean;
  /** What Preview Mail shows, when that is not the whole mail */
  preview?: string;
}

const FACTS: Record<string, AutoJobFacts> = {
  silverRate: { days: 'Mon to Fri', weekdaysOnly: true, pressEndsRound: true },
  approveDate: { days: 'Mon to Fri', weekdaysOnly: true, pressEndsRound: true, preview: 'Shows it as it would be sent now, without the Excel file.' },
  salesTarget: { days: 'Fridays' },
  oldPending: { days: 'Fridays', readersPerGroup: true, preview: 'Shows the mail of the first sales group that has orders, as it would be sent now.' },
  exchangeRate: { days: 'Once a month' },
};

export function autoJobFacts(jobId: string): AutoJobFacts {
  return Object.hasOwn(FACTS, jobId) ? FACTS[jobId] : {};
}
