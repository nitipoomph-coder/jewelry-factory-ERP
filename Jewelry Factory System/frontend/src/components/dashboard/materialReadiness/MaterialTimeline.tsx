import { useMemo } from 'react';
import { MATERIAL_BUCKET_BY_ID, MATERIAL_TONE_COLOR, TIMELINE_MAX_ROWS } from '../../../config/materialBuckets';
import type { MaterialFilterBasis, MaterialLine } from '../../../types/materialForecast';
import { MaterialItemPhoto } from './MaterialItemPhoto';
import { addDaysYmd, diffDays, dueLabel, fmtDateShort, fmtQty, lineKey } from './materialFormat';

interface MaterialTimelineProps {
  /** Lines in the four board buckets (short/ready), already filtered by the page */
  lines: MaterialLine[];
  today: string;
  basis: MaterialFilterBasis;
  onOpenLine: (line: MaterialLine) => void;
}

const LABEL_COL = 260;

/** Ready date vs due date (factory or customer, by `basis`) per order line: the window in which the order can be produced. */
export function MaterialTimeline({ lines, today, basis, onOpenLine }: MaterialTimelineProps) {
  const dueText = dueLabel(basis);
  const model = useMemo(() => {
    const dated = lines.filter(l => l.due).slice(0, TIMELINE_MAX_ROWS);
    let min = addDaysYmd(today, -7);
    let max = addDaysYmd(today, 35);
    for (const l of dated) {
      for (const d of [l.due, l.readyDate]) {
        if (!d) continue;
        if (d < min) min = d;
        if (d > max) max = d;
      }
    }
    const start = addDaysYmd(min, -2);
    const end = addDaysYmd(max, 5);
    const span = Math.max(diffDays(end, start), 1);
    const step = span > 120 ? 14 : 7;
    const ticks: string[] = [];
    for (let d = start; d <= end; d = addDaysYmd(d, step)) ticks.push(d);
    return { rows: dated, hidden: lines.length - dated.length, start, span, ticks };
  }, [lines, today]);

  const pct = (ymd: string) => `${Math.min(Math.max((diffDays(ymd, model.start) / model.span) * 100, 0), 100)}%`;

  if (model.rows.length === 0) {
    return <p className="m-0 py-6 text-[length:var(--erp-text-body)] text-[var(--color-text-tertiary)]">No order lines with a due date in this range.</p>;
  }

  return (
    <div className="flex flex-col gap-2 min-h-0">
      <ul className="m-0 p-0 list-none flex flex-wrap gap-x-5 gap-y-1 text-[length:var(--erp-text-dense)] text-[var(--color-text-secondary)]">
        <li className="flex items-center gap-1.5"><span aria-hidden="true" className="inline-block w-2.5 h-2.5 rounded-full bg-[var(--color-text-primary)]" />Material ready</li>
        <li className="flex items-center gap-1.5"><span aria-hidden="true" className="inline-block w-2.5 h-2.5 rotate-45 bg-[var(--color-ui-interactive)]" />{dueText}</li>
        <li className="flex items-center gap-1.5"><span aria-hidden="true" className="inline-block w-5 h-2 rounded-sm" style={{ background: 'color-mix(in srgb, var(--color-success-500) 55%, transparent)' }} />Time to produce</li>
        <li className="flex items-center gap-1.5"><span aria-hidden="true" className="inline-block w-5 h-2 rounded-sm" style={{ background: 'color-mix(in srgb, var(--color-danger-500) 70%, transparent)' }} />Ready after due</li>
        <li className="flex items-center gap-1.5"><span aria-hidden="true" className="inline-block w-5 h-2 rounded-sm border border-dashed" style={{ borderColor: 'var(--color-warning-500)' }} />Ready date unknown</li>
        <li className="flex items-center gap-1.5"><span aria-hidden="true" className="inline-block w-0.5 h-3 bg-[var(--color-ui-interactive)]" />Today {fmtDateShort(today)}</li>
      </ul>

      <div className="overflow-auto min-h-0">
        <div style={{ minWidth: LABEL_COL + 640 }}>
          <div className="sticky top-0 z-[2] grid bg-[var(--color-ui-canvas)] border-b border-[var(--color-border-light)]" style={{ gridTemplateColumns: `${LABEL_COL}px minmax(0, 1fr)` }}>
            <div className="px-2 py-2 text-[length:var(--erp-text-control)] font-bold text-[var(--color-text-secondary)]">Order line</div>
            <div className="relative h-8">
              {model.ticks.map(t => (
                <span key={t} className="absolute top-2 text-[length:var(--erp-text-dense)] text-[var(--color-text-secondary)] whitespace-nowrap" style={{ left: pct(t) }}>
                  {fmtDateShort(t)}
                </span>
              ))}
            </div>
          </div>

          {model.rows.map(line => {
            const due = line.due as string;
            const unknown = line.readyDate == null;
            const ready = line.readyDate ?? today;
            const late = !unknown && ready > due;
            const from = unknown ? today : ready < due ? ready : due;
            const to = unknown ? due : ready < due ? due : ready;
            const slack = diffDays(due, ready);
            const label = unknown
              ? 'Ready date unknown (no PO)'
              : late
                ? `${diffDays(ready, due)} d late`
                : `${slack} d slack`;
            const labelColor = unknown ? MATERIAL_TONE_COLOR.warn : late ? MATERIAL_TONE_COLOR.bad : MATERIAL_TONE_COLOR.ok;
            const barBg = unknown
              ? 'color-mix(in srgb, var(--color-warning-500) 25%, transparent)'
              : late
                ? 'color-mix(in srgb, var(--color-danger-500) 70%, transparent)'
                : 'color-mix(in srgb, var(--color-success-500) 55%, transparent)';
            const def = MATERIAL_BUCKET_BY_ID[line.bucket];
            return (
              <div key={lineKey(line)} className="grid border-b border-[var(--color-border-light)]" style={{ gridTemplateColumns: `${LABEL_COL}px minmax(0, 1fr)` }}>
                <button
                  type="button"
                  onClick={() => onOpenLine(line)}
                  className="flex items-center gap-2.5 px-2 py-2 text-left bg-transparent border-0 cursor-pointer hover:bg-[var(--color-ui-raised)]"
                  title={def.label}
                >
                  <MaterialItemPhoto itemNo={line.itemNo} size={44} />
                  <span className="flex flex-col min-w-0">
                    <strong className="text-[length:var(--erp-text-body)] text-[var(--color-text-primary)] truncate">{line.itemNo}</strong>
                    <span className="text-[length:var(--erp-text-dense)] text-[var(--color-text-secondary)] truncate">
                      {line.ordNo} / {line.ordLineNo} · {fmtQty(line.itemQty)} pcs
                    </span>
                  </span>
                </button>
                <div className="relative" style={{ minHeight: 56 }}>
                  <span aria-hidden="true" className="absolute top-0 bottom-0 w-0.5 bg-[var(--color-ui-interactive)]" style={{ left: pct(today) }} />
                  <span
                    aria-hidden="true"
                    className="absolute rounded-sm"
                    style={{
                      top: '50%', height: 8, marginTop: -4, left: pct(from),
                      width: `calc(${pct(to)} - ${pct(from)})`,
                      background: barBg,
                      border: unknown ? '1px dashed var(--color-warning-500)' : undefined,
                    }}
                  />
                  {!unknown && (
                    <span aria-hidden="true" className="absolute rounded-full bg-[var(--color-text-primary)]" style={{ top: '50%', width: 12, height: 12, margin: '-6px 0 0 -6px', left: pct(ready) }} />
                  )}
                  <span aria-hidden="true" className="absolute rotate-45 bg-[var(--color-ui-interactive)]" style={{ top: '50%', width: 11, height: 11, margin: '-5.5px 0 0 -5.5px', left: pct(due) }} />
                  <span
                    className="absolute text-[length:var(--erp-text-dense)] font-semibold whitespace-nowrap"
                    style={{ top: 6, left: `calc(${pct(to)} + 10px)`, color: labelColor }}
                  >
                    Due {fmtDateShort(due)} · {label}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {model.hidden > 0 && (
        <p className="m-0 text-[length:var(--erp-text-dense)] text-[var(--color-text-tertiary)]">
          Showing the {model.rows.length} lines due soonest. {fmtQty(model.hidden)} more are in the table.
        </p>
      )}
    </div>
  );
}
