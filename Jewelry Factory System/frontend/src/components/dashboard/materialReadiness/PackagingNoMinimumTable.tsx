import { useState } from 'react';
import { MATERIAL_TONE_COLOR, PARTS_PAGE_SIZE } from '../../../config/materialBuckets';
import type { PackagingStockRow } from '../../../types/materialForecast';
import { fmtDateShort, fmtQty } from './materialFormat';

const HEADERS = ['Code', 'On hand', 'Issued last 90 days', 'Last issue', 'PO open (document not closed)'];
const RIGHT = new Set([1, 2]);

interface PackagingNoMinimumTableProps {
  rows: PackagingStockRow[];
  /** True while a search is typed (changes the empty message) */
  searching: boolean;
}

/**
 * Active packaging codes issued in the last 90 days that have NO minimum in the packaging master, so the stock list cannot watch
 * them. Lowest balance first. Reference only: the minimum is kept in the Item Cost program and nothing is guessed here.
 */
export function PackagingNoMinimumTable({ rows, searching }: PackagingNoMinimumTableProps) {
  const [visible, setVisible] = useState(PARTS_PAGE_SIZE);
  const shown = rows.slice(0, visible);
  return (
    <>
      <div className="overflow-auto min-h-0">
        <table className="w-full border-collapse text-[length:var(--erp-text-body)]" style={{ minWidth: 800 }}>
          <thead>
            <tr className="bg-[var(--color-table-header)] text-left text-[length:var(--erp-text-control)] text-[var(--color-text-primary)]">
              {HEADERS.map((h, i) => (
                <th key={h} scope="col" className={`px-3 py-2 font-bold sticky top-0 bg-[var(--color-table-header)] ${RIGHT.has(i) ? 'text-right' : ''}`}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((r, i) => {
              const unit = r.unit ? <span className="text-[var(--color-text-tertiary)]"> {r.unit.toLowerCase()}</span> : null;
              return (
                <tr key={r.code} className={`border-b border-[var(--color-border-light)] align-top ${i % 2 ? 'bg-[var(--color-table-row-alt)]' : ''}`}>
                  <td className="px-3 py-2">
                    <span className="font-semibold text-[var(--color-text-primary)]">{r.code}</span>
                    <div className="max-w-[360px] line-clamp-2 break-words text-[length:var(--erp-text-dense)] text-[var(--color-text-tertiary)]" title={r.desc}>{r.type}{r.desc && r.desc !== r.type ? ` · ${r.desc}` : ''}</div>
                  </td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    {r.balance == null ? '—' : r.balance < 0 ? (
                      <span className="font-semibold" style={{ color: MATERIAL_TONE_COLOR.warn }} title="More was issued than received, so the balance is not verified">Not verified</span>
                    ) : <>{fmtQty(r.balance)}{unit}</>}
                  </td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">{fmtQty(r.recentOut)}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{r.lastOut ? fmtDateShort(r.lastOut) : '—'}</td>
                  <td className="px-3 py-2">
                    {r.poLines > 0 ? (
                      <>
                        {fmtQty(r.poQty)}{unit}
                        {r.poNextDue && <span className="text-[var(--color-text-tertiary)]"> · due {fmtDateShort(r.poNextDue)}</span>}
                        <div className="text-[length:var(--erp-text-dense)] text-[var(--color-text-tertiary)]">{r.poDocs.join(', ')}{r.poDocsMore ? ' …' : ''}</div>
                      </>
                    ) : '—'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {rows.length === 0 && (
          <p className="m-0 py-6 text-center text-[var(--color-text-tertiary)]">
            {searching ? 'No code matches the search.' : 'Every active code in use has a minimum.'}
          </p>
        )}
      </div>
      {rows.length > shown.length && (
        <button
          type="button"
          onClick={() => setVisible(v => v + PARTS_PAGE_SIZE)}
          className="self-start px-1 py-1 text-[length:var(--erp-text-control)] font-bold bg-transparent border-0 cursor-pointer text-[var(--color-ui-interactive)] hover:underline"
        >
          Show {fmtQty(Math.min(PARTS_PAGE_SIZE, rows.length - shown.length))} more ({fmtQty(rows.length - shown.length)} left)
        </button>
      )}
    </>
  );
}
