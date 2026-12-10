import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { MATERIAL_TONE_COLOR, PARTS_PAGE_SIZE } from '../../../config/materialBuckets';
import type { MaterialLine, MaterialPart } from '../../../types/materialForecast';
import { MaterialItemPhoto } from './MaterialItemPhoto';
import { CHIP_CLASS, fmtDateShort, fmtQty, partKey, partListStatus } from './materialFormat';

interface MaterialPartsTableProps {
  /** Every part with open need across ALL open orders (stock is shared, so these numbers ignore the page filters) */
  parts: MaterialPart[];
  /** The order lines in the current view: decide which parts are listed and the "Lines in view" count */
  lines: MaterialLine[];
  onOpenPart: (part: MaterialPart) => void;
}

const HEADERS = ['Part', 'On hand', 'Open need', 'Missing', 'PO open', 'Lines in view', 'Status'];
const RIGHT = new Set([1, 2, 3, 5]);

/**
 * Parts view: one row per part used by the lines in view, worst shortage first. Stock numbers are for all open orders
 * (the allocation is shared across factories and dates); only "Lines in view" follows the page filters.
 */
export function MaterialPartsTable({ parts, lines, onOpenPart }: MaterialPartsTableProps) {
  const [search, setSearch] = useState('');
  const [shortOnly, setShortOnly] = useState(false);
  const [visible, setVisible] = useState(PARTS_PAGE_SIZE);

  // Lines in view that use each part
  const lineCount = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of lines) for (const p of l.parts) m.set(partKey(p), (m.get(partKey(p)) ?? 0) + 1);
    return m;
  }, [lines]);

  const rows = useMemo(() => {
    const q = search.trim().toUpperCase();
    return parts.filter(p => {
      if (!lineCount.has(partKey(p))) return false;
      if (shortOnly && !(p.shortage > 0 && !p.noBaseline)) return false;
      return !q || p.code.toUpperCase().includes(q) || p.desc.toUpperCase().includes(q);
    });
  }, [parts, lineCount, shortOnly, search]);

  const shown = rows.slice(0, visible);

  return (
    <div className="flex flex-col gap-2 min-h-0">
      <div className="flex flex-wrap items-center gap-3">
        <label className="relative flex items-center">
          <span className="sr-only">Search part code or description</span>
          <Search size={14} aria-hidden="true" className="absolute left-2.5 text-[var(--color-text-tertiary)]" />
          <input
            type="search"
            value={search}
            onChange={e => { setSearch(e.target.value); setVisible(PARTS_PAGE_SIZE); }}
            placeholder="Part code or description"
            className="h-8 w-64 pl-8 pr-2 rounded-md border border-[var(--color-border-default)] bg-[var(--color-ui-surface)] text-[var(--color-text-primary)] text-[length:var(--erp-text-body)]"
          />
        </label>
        <button
          type="button"
          aria-pressed={shortOnly}
          onClick={() => { setShortOnly(v => !v); setVisible(PARTS_PAGE_SIZE); }}
          className={CHIP_CLASS}
          style={shortOnly ? { background: 'var(--color-ui-selected)', borderColor: 'var(--color-ui-interactive)' } : undefined}
        >
          Short only
        </button>
        <span className="text-[length:var(--erp-text-dense)] text-[var(--color-text-tertiary)]">
          {fmtQty(rows.length)} parts · stock, need and PO cover all open orders, not only the lines in view
        </span>
      </div>

      <div className="overflow-auto min-h-0">
        <table className="w-full border-collapse text-[length:var(--erp-text-body)]" style={{ minWidth: 980 }}>
          <thead>
            <tr className="bg-[var(--color-table-header)] text-left text-[length:var(--erp-text-control)] text-[var(--color-text-primary)]">
              {HEADERS.map((h, i) => (
                <th key={h} scope="col" className={`px-3 py-2 font-bold sticky top-0 bg-[var(--color-table-header)] ${RIGHT.has(i) ? 'text-right' : ''}`}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((p, i) => {
              const st = partListStatus(p);
              const unit = p.unit ? <span className="text-[var(--color-text-tertiary)]"> {p.unit.toLowerCase()}</span> : null;
              return (
                <tr
                  key={partKey(p)}
                  onClick={() => onOpenPart(p)}
                  className={`cursor-pointer border-b border-[var(--color-border-light)] hover:bg-[var(--color-ui-selected)] ${i % 2 ? 'bg-[var(--color-table-row-alt)]' : ''}`}
                >
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-2.5">
                      {p.kind === 'finding' && <MaterialItemPhoto partCode={p.code} size={45} width={60} />}
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={e => { e.stopPropagation(); onOpenPart(p); }}
                          className="bg-transparent border-0 p-0 font-semibold text-[var(--color-ui-interactive)] cursor-pointer hover:underline"
                        >
                          {p.code}
                        </button>
                        {p.kind === 'packaging' && <span className="ml-1.5 text-[length:var(--erp-text-dense)] text-[var(--color-text-tertiary)]">packaging</span>}
                        {p.desc && <div className="max-w-[260px] line-clamp-3 break-words text-[length:var(--erp-text-dense)] text-[var(--color-text-tertiary)]" title={p.desc}>{p.desc}</div>}
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-2 text-right whitespace-nowrap" title={p.viaPo ? 'Labels are bought per order: stock is not used' : undefined}>{p.viaPo ? '—' : <>{fmtQty(p.balance)}{unit}</>}</td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">{fmtQty(p.openNeed)}{unit}</td>
                  <td className="px-3 py-2 text-right whitespace-nowrap font-bold" style={{ color: p.shortage > 0 && !p.noBaseline ? MATERIAL_TONE_COLOR.bad : undefined }}>
                    {p.noBaseline || p.shortage <= 0 ? '—' : fmtQty(p.shortage)}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    {p.incomingOpen > 0 ? (
                      <>
                        {fmtQty(p.incomingOpen)}{unit}
                        {p.nextEta && <span className="text-[var(--color-text-tertiary)]"> · from {fmtDateShort(p.nextEta)}</span>}
                      </>
                    ) : '—'}
                    {p.incomingOverdue > 0 && (
                      <div className="text-[length:var(--erp-text-dense)] font-semibold" style={{ color: MATERIAL_TONE_COLOR.bad }}>
                        {fmtQty(p.incomingOverdue)} overdue since {fmtDateShort(p.overdueEta)}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right">{fmtQty(lineCount.get(partKey(p)) ?? 0)}</td>
                  <td className="px-3 py-2 whitespace-nowrap font-semibold" style={{ color: MATERIAL_TONE_COLOR[st.tone] }} title={st.title}>{st.text}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {rows.length === 0 && (
          <p className="m-0 py-6 text-center text-[var(--color-text-tertiary)]">No parts match.</p>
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
    </div>
  );
}
