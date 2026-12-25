import { useState } from 'react';
import type { AutoJobHistoryItem } from '../../../types/autoJobs';
import { HISTORY_STATUS_META, fmtThaiTime } from './autoJobFormat';
import { dayText, hhmm, messageParts, sentence, splitPress } from './jobStory';
import './jobPanel.css';

interface HistoryRowProps {
  row: AutoJobHistoryItem;
  /** Written in front when the list holds several mails, or when the row stands alone and needs its day */
  lead?: string;
  /** How often the same failure came in a row, and when it came first */
  count?: number;
  since?: string;
}

function HistoryRow({ row, lead, count = 1, since }: HistoryRowProps) {
  const meta = HISTORY_STATUS_META[row.status];
  const [first, ...rest] = messageParts(row.message).map(sentence);
  // A late run or another try has its own time, so it says which round it was. A press by hand names its time in the message.
  const round = row.round && row.round !== hhmm(row.at) && !splitPress(row.message).press ? row.round : null;
  return (
    <li className={`job-history__row ${lead ? 'job-history__row--lead' : ''}`}>
      {lead && <span className="font-semibold">{lead}</span>}
      <span className="tabular-nums text-[var(--color-text-secondary)]">{fmtThaiTime(row.at)}</span>
      <span>
        <span className="font-semibold" style={{ color: meta.color }}>{meta.label}</span>
        {round && <span className="job-history__more">{round} round</span>}
      </span>
      <span className="min-w-0 break-words">
        {first}
        {rest.map(part => <span key={part} className="job-history__more">{part}</span>)}
        {count > 1 && since && <span className="job-history__more">{count} times, the first at {fmtThaiTime(since)}</span>}
      </span>
    </li>
  );
}

/** The line a mail writes on a day it rests: "Weekend (...)", "Not a Friday (...)", "Not the day of the month ..." */
const isDayOff = (row: AutoJobHistoryItem): boolean => row.status === 'skipped' && /^(Weekend|Sunday|Not (a|the) )/.test(row.message);

/** The result of the last run, for a day without a round. A failed try that was tried again is not a result, and neither is the line of a day off. */
export function LastRun({ jobId, rows }: { jobId: string; rows: AutoJobHistoryItem[] }) {
  const last = rows.find(r => r.jobId === jobId && r.status !== 'retrying' && !isDayOff(r));
  return (
    <section aria-label="Last run">
      <h3 className="job-block__title">Last run</h3>
      {last ? <ul className="m-0 p-0 list-none"><HistoryRow row={last} lead={dayText(last.at)} /></ul> : <p className="m-0 text-[var(--color-text-secondary)]">{rows.length ? `None in the latest ${rows.length} runs.` : 'No runs yet.'}</p>}
    </section>
  );
}

/** A round that waits for a price writes the same failure every minute; one line says it for all of them */
function foldSameFailures(rows: AutoJobHistoryItem[]): Required<Pick<HistoryRowProps, 'row' | 'count' | 'since'>>[] {
  const lines: Required<Pick<HistoryRowProps, 'row' | 'count' | 'since'>>[] = [];
  for (const row of rows) {
    const last = lines.at(-1);
    if (last && row.status === 'retrying' && last.row.status === 'retrying' && last.row.jobId === row.jobId && last.row.round === row.round && last.row.message === row.message) {
      last.count += 1;
      last.since = row.at;
    } else lines.push({ row, count: 1, since: row.at });
  }
  return lines;
}

interface JobHistoryProps {
  jobId: string;
  rows: AutoJobHistoryItem[];
  jobLabels: Record<string, string>;
  now: number;
}

/** Past runs and failed attempts of this mail, newest first, one group per day. Every mail is one click away. */
export function JobHistory({ jobId, rows, jobLabels, now }: JobHistoryProps) {
  const [all, setAll] = useState(false);
  const shown = all ? rows : rows.filter(r => r.jobId === jobId);
  const days = new Map<string, AutoJobHistoryItem[]>();
  for (const row of shown) {
    const day = dayText(row.at);
    days.set(day, [...(days.get(day) ?? []), row]);
  }
  const today = dayText(now);

  return (
    <div className="job-history">
      <label className="job-history__all">
        <input type="checkbox" checked={all} onChange={e => setAll(e.target.checked)} />
        Show every mail
      </label>
      <div className="job-history__scroll content-scrollbar" tabIndex={0} role="region" aria-label="Past runs">
        {[...days].map(([day, items]) => (
          <section key={day} aria-label={day}>
            <h3 className="job-block__title">{day === today ? 'Today' : day}</h3>
            <ul className="m-0 p-0 list-none">
              {foldSameFailures(items).map((line, i) => <HistoryRow key={`${line.row.at}:${line.row.jobId}:${i}`} {...line} lead={all ? (jobLabels[line.row.jobId] ?? line.row.jobId).replace(/ Mail$/, '') : undefined} />)}
            </ul>
          </section>
        ))}
        {!shown.length && <p className="m-0 text-[var(--color-text-tertiary)]">{rows.length ? `This mail is not in the latest ${rows.length} runs.` : 'No runs yet.'}</p>}
      </div>
    </div>
  );
}
