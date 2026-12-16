import type { AutoJobHistoryItem } from '../../../types/autoJobs';
import { HISTORY_STATUS_META, fmtThaiDateTime } from './autoJobFormat';

const HEADERS = ['Time (Thailand)', 'For date', 'Result', 'Message'];

/** Latest runs and failed attempts, newest first. */
export function AutoJobHistoryTable({ rows, jobLabels }: { rows: AutoJobHistoryItem[]; jobLabels: Record<string, string> }) {
  return (
    <section aria-label="Run history" className="flex flex-col gap-2">
      <h2 className="m-0 text-[length:var(--erp-text-section)] font-bold text-[var(--color-text-primary)]">Run history</h2>
      <div className="overflow-auto">
        <table className="w-full border-collapse text-[length:var(--erp-text-body)]" style={{ minWidth: 640 }}>
          <thead>
            <tr className="bg-[var(--color-table-header)] text-left text-[length:var(--erp-text-control)] text-[var(--color-text-primary)]">
              {HEADERS.map(h => (
                <th key={h} scope="col" className="px-3 py-2 font-bold sticky top-0 bg-[var(--color-table-header)]">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const meta = HISTORY_STATUS_META[r.status];
              return (
                <tr key={`${r.at}:${r.jobId}`} className={`border-b border-[var(--color-border-light)] align-top ${i % 2 ? 'bg-[var(--color-table-row-alt)]' : ''}`}>
                  <td className="px-3 py-2 whitespace-nowrap">{fmtThaiDateTime(r.at)}</td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    {r.dateThai}
                    <div className="text-[length:var(--erp-text-dense)] text-[var(--color-text-tertiary)]">{jobLabels[r.jobId] ?? r.jobId}</div>
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap font-semibold" style={{ color: meta.color }}>{meta.label}</td>
                  <td className="px-3 py-2">{r.message}</td>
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
