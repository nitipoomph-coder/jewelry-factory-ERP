/**
 * What the Test Mail page says about each mail before it is sent: what it holds, and the rules of a test that surprise people.
 * Keyed by job id. A job without an entry still works on the page and shows the general text, so a new job needs nothing here.
 * The rules are the backend's (docs/modules/auto-jobs-*.md); change the text when a rule changes.
 */
export interface TestMailNote {
  /** What the mail holds, one sentence */
  holds: string;
  /** Rules worth knowing before a test, one sentence each */
  rules: string[];
  /** Added to the question before a send, when more than one mail arrives */
  beforeSend?: string;
}

const NOTES: Record<string, TestMailNote> = {
  silverRate: {
    holds: 'The 08:00 Kitco silver price, the THB per kilo table and three charts.',
    rules: [
      'Fails before 08:00: the 08:00 price is not out yet.',
      'Market closed (weekend or holiday): no test mail and no preview.',
      'Preview uses the latest price, so its number can differ.',
      'The THB table follows its switch on the Auto Jobs page.',
    ],
  },
  approveDate: {
    holds: 'The orders Sales approved that wait for the next round.',
    rules: [
      'Right after a round there are usually none. That is normal.',
      'With no orders the mail says "No orders received".',
      'The Excel file follows its switch on the Auto Jobs page.',
      'Preview does not show the Excel file.',
    ],
  },
  salesTarget: {
    holds: 'The sales of this month so far against the target.',
    rules: [
      'Works on any day.',
      'Skipped when the month has no target in the config file.',
    ],
  },
  oldPending: {
    holds: 'The old open orders, one mail for each sales group that has some.',
    rules: [
      'Several mails can arrive, all at the test address.',
      'Preview shows the first group only, without attached files.',
    ],
    beforeSend: 'It sends one mail per sales group, so several can arrive.',
  },
};

const GENERAL: TestMailNote = {
  holds: 'The same mail this job sends by itself.',
  rules: ['Preview does not show attached files.'],
};

export function testMailNote(jobId: string): TestMailNote {
  return Object.hasOwn(NOTES, jobId) ? NOTES[jobId] : GENERAL;
}
