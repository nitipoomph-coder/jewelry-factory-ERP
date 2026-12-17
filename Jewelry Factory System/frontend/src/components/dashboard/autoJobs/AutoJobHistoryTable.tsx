import { useState } from 'react';
import type { AutoJobHistoryItem } from '../../../types/autoJobs';
import { HISTORY_STATUS_META, fmtThaiDateTimeSeconds, fmtThaiDay } from './autoJobFormat';
import './autoJobs.css';

const HEADERS = ['Time (Thailand)', 'Routine', 'For date', 'Round', 'Result', 'Message'];
const LONG_MESSAGE = 110; // longer messages show two lines until "More" is pressed

/**
 * Latest runs and failed attempts, newest first. It takes the height the page has left and scrolls inside itself
 * (the header stays), so a long history never makes the page taller. Long messages are cut to two lines with a More button.
 */
export function AutoJobHistoryTable({ rows, jobLabels }: { rows: AutoJobHistoryItem[]; jobLabels: Record<string, string> }) {
  const [open, setOpen] = useState<Set<number>>(new Set());
  const toggle = (i: number) => setOpen(prev => {
    const next = new Set(prev);
    if (!next.delete(i)) next.add(i);
    return next;
  });

  return (
    <section aria-label="Run history" className="autojobs-history flex flex-col gap-2 flex-1 min-h-[160px]">
      <h2 className="m-0 text-[length:var(--erp-text-section)] font-bold text-[var(--color-text-primary)]">Run history</h2>
      <div className="autojobs-history-scroll flex-1 min-h-0 overflow-auto">
        <table className="w-full border-collapse text-[length:var(--erp-text-body)]" style={{ minWidth: 820 }}>
          <caption className="sr-only">Latest runs and failed attempts, newest first</caption>
          <thead>
            <tr className="bg-[var(--color-table-header)] text-left text-[length:var(--erp-text-control)] text-[var(--color-text-primary)]">
              {HEADERS.map(h => (
                <th key={h} scope="col" className="px-3 py-2 font-bold sticky top-0 z-[1] bg-[var(--color-table-header)]">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const meta = HISTORY_STATUS_META[r.status];
              const long = r.message.length > LONG_MESSAGE;
              const expanded = open.has(i);
              return (
                <tr key={`${r.at}:${r.jobId}:${i}`} className={`border-b border-[var(--color-border-light)] align-top ${i % 2 ? 'bg-[var(--color-table-row-alt)]' : ''}`}>
                  <td className="px-3 py-2 whitespace-nowrap tabular-nums">{fmtThaiDateTimeSeconds(r.at)}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{jobLabels[r.jobId] ?? r.jobId}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{fmtThaiDay(r.dateThai)}</td>
                  <td className="px-3 py-2 whitespace-nowrap tabular-nums text-[var(--color-text-secondary)]">{r.round ?? '—'}</td>
                  <td className="px-3 py-2 whitespace-nowrap font-semibold" style={{ color: meta.color }}>{meta.label}</td>
                  <td className="px-3 py-2">
                    <span className={long && !expanded ? 'line-clamp-2' : ''}>{r.message}</span>
                    {long && (
                      <button
                        type="button"
                        aria-expanded={expanded}
                        onClick={() => toggle(i)}
                        className="mt-0.5 cursor-pointer border-0 bg-transparent p-0 text-[length:var(--erp-text-dense)] font-semibold text-[var(--color-text-primary)] underline"
                      >
                        {expanded ? 'Less' : 'More'}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {rows.length === 0 && <p className="m-0 py-6 text-center text-[var(--color-text-tertiary)]">No runs yet.</p>}
      </div>
    </section>
  );
}
