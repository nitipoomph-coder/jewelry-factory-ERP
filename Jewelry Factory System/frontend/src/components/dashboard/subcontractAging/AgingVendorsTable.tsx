import { useMemo } from 'react';
import { MATERIAL_TONE_COLOR } from '../../../config/materialBuckets';
import { agingBucketOf } from '../../../config/agingBuckets';
import type { AgingLine } from '../../../types/subcontract';
import { fmtQty } from '../materialReadiness/materialFormat';
import { fmtOpenByUnit } from './agingFormat';

const HEADERS = ['Vendor', 'Open lines', 'Open qty', 'Oldest', 'Past due lines'];
const RIGHT = new Set([1, 3, 4]);

interface VendorTotal {
  code: string;
  name: string;
  lines: AgingLine[];
  oldest: number;
  pastDue: number;
}

interface AgingVendorsTableProps {
  rows: AgingLine[];
  onSelectVendor: (code: string) => void;
}

/** Who holds the work: open lines per vendor, oldest first. A vendor opens its lines in the other view. */
export function AgingVendorsTable({ rows, onSelectVendor }: AgingVendorsTableProps) {
  const vendors = useMemo(() => {
    const map = new Map<string, VendorTotal>();
    for (const r of rows) {
      let v = map.get(r.vendorCode);
      if (!v) {
        v = { code: r.vendorCode, name: r.vendorName, lines: [], oldest: 0, pastDue: 0 };
        map.set(r.vendorCode, v);
      }
      v.lines.push(r);
      if (r.ageDays > v.oldest) v.oldest = r.ageDays;
      if (r.overdueDays > 0) v.pastDue += 1;
    }
    return [...map.values()].sort((a, b) => b.oldest - a.oldest || a.code.localeCompare(b.code));
  }, [rows]);

  return (
    <div className="overflow-auto min-h-0">
      <table className="w-full border-collapse text-[length:var(--erp-text-body)]" style={{ minWidth: 720 }}>
        <thead>
          <tr className="bg-[var(--color-table-header)] text-left text-[length:var(--erp-text-control)] text-[var(--color-text-primary)]">
            {HEADERS.map((h, i) => (
              <th key={h} scope="col" className={`px-3 py-2 font-bold sticky top-0 bg-[var(--color-table-header)] ${RIGHT.has(i) ? 'text-right' : ''}`}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {vendors.map((v, i) => (
            <tr key={v.code} className={`border-b border-[var(--color-border-light)] align-top ${i % 2 ? 'bg-[var(--color-table-row-alt)]' : ''}`}>
              <td className="px-3 py-2">
                <button
                  type="button"
                  onClick={() => onSelectVendor(v.code)}
                  title="Show this vendor's open lines"
                  className="bg-transparent border-0 p-0 text-left cursor-pointer font-semibold text-[var(--color-ui-interactive)] hover:underline text-[length:inherit]"
                >
                  {v.code}
                </button>
                {v.name && <div className="max-w-[320px] truncate text-[length:var(--erp-text-dense)] text-[var(--color-text-tertiary)]" title={v.name}>{v.name}</div>}
              </td>
              <td className="px-3 py-2 text-right">{fmtQty(v.lines.length)}</td>
              <td className="px-3 py-2 whitespace-nowrap">{fmtOpenByUnit(v.lines)}</td>
              <td className="px-3 py-2 text-right whitespace-nowrap">
                <span className="font-semibold" style={{ color: agingBucketOf(v.oldest).color }}>{fmtQty(v.oldest)}</span>
                <span className="text-[var(--color-text-tertiary)]"> d</span>
              </td>
              <td className="px-3 py-2 text-right" style={v.pastDue > 0 ? { color: MATERIAL_TONE_COLOR.bad } : undefined}>{fmtQty(v.pastDue)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {vendors.length === 0 && (
        <p className="m-0 py-6 text-center text-[var(--color-text-tertiary)]">No vendor has open work with these filters.</p>
      )}
    </div>
  );
}
