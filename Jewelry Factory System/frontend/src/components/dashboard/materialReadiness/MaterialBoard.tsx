import { useMemo } from 'react';
import { BOARD_CARDS_PER_COLUMN, MATERIAL_BUCKETS, MATERIAL_TONE_COLOR } from '../../../config/materialBuckets';
import type { MaterialBucketId, MaterialLine } from '../../../types/materialForecast';
import { MaterialItemPhoto } from './MaterialItemPhoto';
import { daysLeftText, dueMargin, fmtDateShort, fmtQty, lineKey, lineMessage } from './materialFormat';

interface MaterialBoardProps {
  lines: MaterialLine[];
  today: string;
  onOpenLine: (line: MaterialLine) => void;
  onShowAll: (bucket: MaterialBucketId) => void;
}

/** Status columns (short/ready) with item photos; each column draws only the worst N cards. */
export function MaterialBoard({ lines, today, onOpenLine, onShowAll }: MaterialBoardProps) {
  const columns = useMemo(
    () =>
      MATERIAL_BUCKETS.filter(b => b.onBoard).map(b => {
        const items = lines.filter(l => l.bucket === b.id);
        return { def: b, total: items.length, items: items.slice(0, BOARD_CARDS_PER_COLUMN) };
      }),
    [lines],
  );

  return (
    <div
      className="grid min-h-0 overflow-auto"
      style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))' }}
    >
      {columns.map((col, idx) => {
        const Icon = col.def.icon;
        return (
          <section
            key={col.def.id}
            aria-label={col.def.label}
            className={`flex flex-col min-w-0 px-3 ${idx > 0 ? 'border-l border-[var(--color-border-light)]' : ''}`}
          >
            <header className="sticky top-0 z-[1] bg-[var(--color-ui-canvas)] pt-1 pb-2 border-b-[3px] border-solid" style={{ borderBottomColor: col.def.color }} title={col.def.action}>
              <h2 className="m-0 flex items-center justify-between gap-2 text-[length:var(--erp-text-body)] font-bold text-[var(--color-text-primary)]">
                <span className="flex items-center gap-1.5">
                  <Icon size={14} aria-hidden="true" style={{ color: col.def.color }} />
                  {col.def.label}
                </span>
                <span>{fmtQty(col.total)}</span>
              </h2>
            </header>

            {col.total === 0 ? (
              <p className="m-0 py-4 text-[length:var(--erp-text-body)] text-[var(--color-text-tertiary)]">Nothing here.</p>
            ) : (
              <ul className="m-0 p-0 list-none">
                {col.items.map(line => {
                  const msg = lineMessage(line, today);
                  const margin = dueMargin(line, today);
                  return (
                    <li key={lineKey(line)} className="border-b border-[var(--color-border-light)]">
                      <button
                        type="button"
                        onClick={() => onOpenLine(line)}
                        className="w-full flex items-start gap-3 py-2.5 px-1 text-left bg-transparent border-0 cursor-pointer hover:bg-[var(--color-ui-raised)]"
                      >
                        <MaterialItemPhoto itemNo={line.itemNo} size={64} />
                        <span className="flex flex-col gap-1 min-w-0">
                          <span className="flex items-baseline justify-between gap-2">
                            <strong className="text-[length:var(--erp-text-panel)] text-[var(--color-text-primary)] truncate">{line.itemNo}</strong>
                            <span className="text-[length:var(--erp-text-body)] font-semibold text-[var(--color-text-primary)] whitespace-nowrap">{fmtQty(line.itemQty)} pcs</span>
                          </span>
                          <span className="flex items-baseline justify-between gap-2 text-[length:var(--erp-text-dense)] text-[var(--color-text-tertiary)]">
                            <span className="truncate">{line.ordNo} / {line.ordLineNo}</span>
                            <span className="whitespace-nowrap" style={{ color: line.overdue ? MATERIAL_TONE_COLOR.bad : undefined, fontWeight: line.overdue ? 700 : 400 }}>
                              {fmtDateShort(line.factoryDue)} · {daysLeftText(line)}
                            </span>
                          </span>
                          <span className="flex items-baseline justify-between gap-2 text-[length:var(--erp-text-dense)] font-semibold">
                            <span className="truncate" style={{ color: MATERIAL_TONE_COLOR[msg.tone] }}>{msg.text}</span>
                            {margin && <span className="whitespace-nowrap" style={{ color: MATERIAL_TONE_COLOR[margin.tone] }}>{margin.text}</span>}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}

            {col.total > col.items.length && (
              <button
                type="button"
                onClick={() => onShowAll(col.def.id)}
                className="self-start my-2 px-1 py-1 text-[length:var(--erp-text-control)] font-bold bg-transparent border-0 cursor-pointer text-[var(--color-ui-interactive)] hover:underline"
              >
                Show all {fmtQty(col.total)} in table
              </button>
            )}
          </section>
        );
      })}
    </div>
  );
}
