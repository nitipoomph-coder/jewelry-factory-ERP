import { useMemo } from 'react';
import { MATERIAL_BUCKETS } from '../../../config/materialBuckets';
import type { MaterialBucketId, MaterialLine } from '../../../types/materialForecast';
import { fmtQty, remainingQty } from './materialFormat';

interface MaterialKpiStripProps {
  lines: MaterialLine[];
  activeBucket: MaterialBucketId | null;
  onSelect: (bucket: MaterialBucketId | null) => void;
}

/** One cell per bucket: order lines (big) and pieces left. A cell opens the table filtered to that bucket. */
export function MaterialKpiStrip({ lines, activeBucket, onSelect }: MaterialKpiStripProps) {
  const stats = useMemo(() => {
    const byBucket = new Map<MaterialBucketId, { lines: number; pcs: number }>();
    for (const b of MATERIAL_BUCKETS) byBucket.set(b.id, { lines: 0, pcs: 0 });
    for (const l of lines) {
      const s = byBucket.get(l.bucket)!;
      s.lines += 1;
      s.pcs += l.bucket === 'done' ? l.itemQty : remainingQty(l);
    }
    return byBucket;
  }, [lines]);

  return (
    <section
      aria-label="Summary"
      className="grid border-y border-[var(--color-border-light)]"
      style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))' }}
    >
      {MATERIAL_BUCKETS.map(b => {
        const s = stats.get(b.id)!;
        const active = activeBucket === b.id;
        return (
          <button
            key={b.id}
            type="button"
            onClick={() => onSelect(active ? null : b.id)}
            aria-pressed={active}
            title={`${b.label}: ${b.action}`}
            className={`flex flex-col items-start gap-0.5 px-3 py-2.5 text-left border-0 border-b-[3px] cursor-pointer ${
              active ? 'bg-[var(--color-ui-selected)]' : 'bg-transparent hover:bg-[var(--color-ui-raised)]'
            }`}
            style={{ borderBottomStyle: 'solid', borderBottomColor: b.color }}
          >
            <span className="text-[length:var(--erp-text-control)] font-bold text-[var(--color-text-secondary)]">{b.label}</span>
            <span className="text-[length:var(--erp-text-kpi)] font-bold leading-tight text-[var(--color-text-primary)]">{fmtQty(s.lines)}</span>
            <span className="text-[length:var(--erp-text-dense)] text-[var(--color-text-tertiary)]">{fmtQty(s.pcs)} pcs</span>
          </button>
        );
      })}
    </section>
  );
}
