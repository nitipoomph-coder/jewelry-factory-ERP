import type { ReactNode } from 'react';
import { Mail } from 'lucide-react';
import { fetchOldPendingPeek } from '../../../services/autoJobsAPI';
import type { AutoJobRunAction, OldPendingMail, OldPendingPeek, OldPendingSalesRow } from '../../../types/autoJobs';
import { FIELD_LABEL, fmtThaiDay, fmtWhole } from './autoJobFormat';
import { FactList, HandNow, RunNow } from './HandRunParts';
import { pressEffect } from './jobStory';
import { ordersText, peopleText, useHandRun, whyClosed, type HandTabProps } from './useHandRun';
import './jobPanel.css';

const mailsText = (n: number): string => `${fmtWhole(n)} ${n === 1 ? 'mail' : 'mails'}`;

/** Every address one send would reach, counted once even when it is in two groups */
const readerCount = (mails: OldPendingMail[]): number => new Set(mails.flatMap(m => [...m.to, ...m.cc, ...m.bcc])).size;

/** "up to 25 Jun", or "1 Jan to 25 Jun" when the config has an upper age limit */
const datesText = ({ from, to }: OldPendingPeek): string => (to ? `dated ${from ? `${fmtThaiDay(from)} to` : 'up to'} ${fmtThaiDay(to)}` : '');

/** One line of the list: a mail, a group that cannot be mailed, or the sales names that are in no mail */
interface Line {
  key: string;
  name: ReactNode;
  sub?: string;
  sales: OldPendingSalesRow[];
  readers: ReactNode;
}

function Readers({ mail }: { mail: OldPendingMail }) {
  return (['to', 'cc', 'bcc'] as const).filter(field => mail[field].length).map(field => (
    <span key={field} className="job-mails__field"><span>{FIELD_LABEL[field]}</span><span className="min-w-0 break-words">{mail[field].join(', ')}</span></span>
  ));
}

const Wrong = ({ error }: { error: string }) => <span className="text-[var(--color-danger-600)]">{error}</span>;

function linesOf({ mails, sales, groupErrors }: OldPendingPeek): Line[] {
  const loose = sales.filter(r => r.group === null);
  const files = (n: number) => (n ? `, ${n} Excel ${n === 1 ? 'file' : 'files'}` : '');
  return [
    ...mails.map(m => ({ key: m.group, name: m.group, sub: `${ordersText(m.orders)}${files(m.attachmentNames.length)}`, sales: sales.filter(r => r.group === m.group), readers: m.error ? <Wrong error={m.error} /> : <Readers mail={m} /> })),
    ...groupErrors.filter(e => mails.every(m => m.group !== e.group)).map(e => ({ key: e.group, name: e.group, sub: 'No orders now', sales: [], readers: <Wrong error={e.error} /> })),
    ...(loose.length ? [{
      key: '', name: <span className="text-[var(--color-warning-600)]">In no mail</span>, sub: ordersText(loose.reduce((n, r) => n + r.orders, 0)), sales: loose,
      readers: 'These names are in no group. Add the exact name to a group in config/autoJobs.json (jobs.oldPending.groups), or give one group "sales": "*".',
    }] : []),
  ];
}

/**
 * Old Pending Orders by hand, on any day (the scheduled mails are Friday only): one mail per sales group that has old orders, with who is in it
 * and who gets it. The schedule keeps its round, so the question says when the readers get the mails twice. Customers never appear.
 */
export function PendingHandRun({ job, day, shown, onRun, onMood }: HandTabProps) {
  const { rootRef, ...hand } = useHandRun<OldPendingPeek>({ shown, read: () => fetchOldPendingPeek(job.id), run: action => onRun(action as AutoJobRunAction), onMood });
  const { data } = hand;
  const problem = hand.readError ?? data?.error ?? null; // no block in the config, a config mistake, or the database could not be read
  const peek = problem ? null : data;
  const mails = peek?.mails ?? [];
  const readers = readerCount(mails);
  const lines = peek ? linesOf(peek) : [];
  const file = mails.flatMap(m => m.attachmentNames)[0];

  return (
    <div ref={rootRef} className="job-blocks" onKeyDown={hand.onKeyDown}>
      <HandNow title="Old orders now" about={peek ? datesText(peek) : undefined} at={peek?.nowThai} hand={hand} problem={problem}>
        <FactList
          facts={[
            { label: 'Orders', value: peek ? fmtWhole(peek.orders) : undefined },
            { label: 'Mails', value: peek ? fmtWhole(mails.length) : undefined },
            { label: 'Readers', value: peek ? fmtWhole(readers) : undefined },
          ]}
        />
      </HandNow>

      <RunNow
        hand={hand}
        blocked={whyClosed(job)}
        actions={[{
          id: 'mail', label: 'Send Mails', risk: 'erp-btn--risk-low', icon: <Mail size={14} aria-hidden="true" />,
          does: 'Sends the mails below now, one per sales group. Nothing is saved.',
          off: problem ? 'The orders could not be read.'
            : peek?.groupErrors.length ? 'Nothing can be sent until the addresses in red below are fixed in config/autoJobs.json.'
              : peek && !mails.length ? 'No sales group has old orders now, so there is nothing to send.' : null,
          question: <><strong>Send {mailsText(mails.length)} to {peopleText(readers)}?</strong> Nothing is saved. {pressEffect(job, 'mail', day)}</>,
        }]}
      />

      <section aria-label="Mails" aria-busy={hand.reading} className="job-fill">
        <h3 className="job-block__title">Mails</h3>
        {!lines.length && <p className="m-0 text-[var(--color-text-secondary)]">{peek ? `No open ${peek.prefixes.join(' or ')} order is ${datesText(peek)}.` : problem ? 'Not known.' : 'Reading the orders…'}</p>}
        {lines.length > 0 && (
          <ul className="job-mails content-scrollbar" tabIndex={0} aria-label="One mail per sales group">
            {lines.map(line => (
              <li key={line.key}>
                <span><strong className="block">{line.name}</strong><span className="job-mails__sub">{line.sub}</span></span>
                <span className="job-mails__names">{line.sales.map(r => <span key={r.name}>{r.name} <strong>{fmtWhole(r.orders)}</strong></span>)}</span>
                <span className="min-w-0">{line.readers}</span>
              </li>
            ))}
          </ul>
        )}
        {file && <p className="job-note">Each sales name has its own Excel file in the mail, for example {file}.</p>}
      </section>
    </div>
  );
}
