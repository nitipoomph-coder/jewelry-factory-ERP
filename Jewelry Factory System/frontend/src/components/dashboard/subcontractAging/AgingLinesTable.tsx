import { useState } from 'react';
import { MATERIAL_TONE_COLOR, PARTS_PAGE_SIZE } from '../../../config/materialBuckets';
import { agingBucketOf } from '../../../config/agingBuckets';
import type { AgingLine } from '../../../types/subcontract';
import { fmtDate, fmtQty } from '../materialReadiness/materialFormat';
import { vendorLabel } from './agingFormat';

const HEADERS = ['Vendor', 'Document', 'Item', 'Order', 'Sent', 'Age', 'Due', 'Open qty'];
const RIGHT = new Set([5, 7]);

interface AgingLinesTableProps {
  /** Already filtered, oldest first */
  rows: AgingLine[];
  /** Page uses the active filters to explain an empty list */
  filtered: boolean;
}

/** Open send-document lines, oldest first. Age counts from the send date; "Due" shows how far past the due date a line is. */
export function AgingLinesTable({ rows, filtered }: AgingLinesTableProps) {
  const [visible, setVisible] = useState(PARTS_PAGE_SIZE);
  const shown = rows.slice(0, visible);
  return (
    <>
      <div className="overflow-auto min-h-0">
        <table className="w-full border-collapse text-[length:var(--erp-text-body)]" style={{ minWidth: 960 }}>
          <thead>
            <tr className="bg-[var(--color-table-header)] text-left text-[length:var(--erp-text-control)] text-[var(--color-text-primary)]">
              {HEADERS.map((h, i) => (
                <th key={h} scope="col" className={`px-3 py-2 font-bold sticky top-0 bg-[var(--color-table-header)] ${RIGHT.has(i) ? 'text-right' : ''}`}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((r, i) => {
              const bucket = agingBucketOf(r.ageDays);
              const unit = r.unit ? r.unit.toLowerCase() : 'pcs';
              return (
                <tr key={`${r.docNo}|${r.listNo}`} className={`border-b border-[var(--color-border-light)] align-top ${i % 2 ? 'bg-[var(--color-table-row-alt)]' : ''}`}>
                  <td className="px-3 py-2">
                    <span className="font-semibold text-[var(--color-text-primary)]">{r.vendorCode}</span>
                    {r.vendorName && <div className="max-w-[260px] truncate text-[length:var(--erp-text-dense)] text-[var(--color-text-tertiary)]" title={vendorLabel(r.vendorCode, r.vendorName)}>{r.vendorName}</div>}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">{r.docNo}<span className="text-[var(--color-text-tertiary)]"> · line {r.listNo}</span></td>
                  <td className="px-3 py-2">
                    <span className="font-semibold text-[var(--color-text-primary)]">{r.itemNo || '—'}</span>
                    {(r.itemType || r.itemMat) && <div className="text-[length:var(--erp-text-dense)] text-[var(--color-text-tertiary)]">{[r.itemType, r.itemMat].filter(Boolean).join(' · ')}</div>}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">{r.ordNo || '—'}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{fmtDate(r.sentDate)}</td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    <span className="font-semibold" style={{ color: bucket.color }}>{fmtQty(r.ageDays)}</span>
                    <span className="text-[var(--color-text-tertiary)]"> d</span>
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    {r.dueDate ? fmtDate(r.dueDate) : '—'}
                    {r.overdueDays > 0 && <div className="text-[length:var(--erp-text-dense)]" style={{ color: MATERIAL_TONE_COLOR.bad }}>{fmtQty(r.overdueDays)} {r.overdueDays === 1 ? 'day' : 'days'} late</div>}
                  </td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    <span className="font-semibold text-[var(--color-text-primary)]">{fmtQty(r.openQty)}</span>
                    <span className="text-[var(--color-text-tertiary)]"> {unit}</span>
                    <div className="text-[length:var(--erp-text-dense)] text-[var(--color-text-tertiary)]">of {fmtQty(r.sentQty)} sent</div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {rows.length === 0 && (
          <p className="m-0 py-6 text-center text-[var(--color-text-tertiary)]">
            {filtered ? 'No open line matches the filters.' : 'No work is waiting to come back.'}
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
