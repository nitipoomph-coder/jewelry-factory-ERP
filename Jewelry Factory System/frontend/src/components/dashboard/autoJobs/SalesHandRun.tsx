import { Mail } from 'lucide-react';
import { fetchSalesTargetPeek } from '../../../services/autoJobsAPI';
import type { AutoJobRunAction, SalesTargetFigures, SalesTargetPeek } from '../../../types/autoJobs';
import { fmtMoney, fmtThaiDay, fmtWhole } from './autoJobFormat';
import { FactList, HandNow, RunNow } from './HandRunParts';
import { pressEffect } from './jobStory';
import { NO_READERS, peopleText, useHandRun, whyClosed, type HandTabProps } from './useHandRun';
import './jobPanel.css';

/** Same four figures, names and order as the mail */
const FIGURES: { label: string; value: (s: SalesTargetFigures) => string }[] = [
  { label: 'Target', value: s => `$${fmtMoney(s.target)}` },
  { label: 'Achieved', value: s => `$${fmtMoney(s.achieved)}` },
  { label: 'Amount to achieve Target', value: s => `$${fmtMoney(s.remaining)}` },
  { label: '% to Target', value: s => `${fmtWhole(s.percent)} %` },
];

/**
 * Sales Target by hand, on any day (the scheduled mail is Friday only): the month so far, up to and including today.
 * The schedule keeps its round, so the question says when the readers get the mail twice.
 */
export function SalesHandRun({ job, day, shown, onRun, onMood }: HandTabProps) {
  const { rootRef, ...hand } = useHandRun<SalesTargetPeek>({ shown, read: () => fetchSalesTargetPeek(job.id), run: action => onRun(action as AutoJobRunAction), onMood });
  const { data } = hand;
  const problem = hand.readError ?? data?.error ?? null; // no target in the config, or the database could not be read
  const sales = problem ? null : data?.sales;
  const people = peopleText(job.recipients.length);

  return (
    <div ref={rootRef} className="job-blocks" onKeyDown={hand.onKeyDown}>
      <HandNow title="Month so far" about={sales && data ? `${fmtThaiDay(data.from)} to ${fmtThaiDay(data.to)}` : undefined} at={sales ? data?.nowThai : undefined} hand={hand} problem={problem}>
        <FactList facts={FIGURES.map(({ label, value }) => ({ label, value: sales ? value(sales) : undefined }))} />
      </HandNow>
      <RunNow
        hand={hand}
        blocked={whyClosed(job)}
        actions={[{
          id: 'mail', label: 'Send Mail', risk: 'erp-btn--risk-low', icon: <Mail size={14} aria-hidden="true" />,
          does: `Sends these figures to ${people} now. Nothing is saved.`,
          off: problem ? 'There are no figures to send.' : job.recipients.length ? null : NO_READERS,
          question: <><strong>Send these figures to {people}?</strong> Nothing is saved. {pressEffect(job, 'mail', day)}</>,
        }]}
      />
    </div>
  );
}
