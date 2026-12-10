import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { MATERIAL_BUCKET_BY_ID, MATERIAL_TONE_COLOR, TABLE_PAGE_SIZE } from '../../../config/materialBuckets';
import type { MaterialBucketId, MaterialFilterBasis, MaterialLine } from '../../../types/materialForecast';
import { CHIP_CLASS, customerGroupLabel, daysLeftText, dueLabel, dueMargin, fmtDate, fmtQty, isOpenOverdue, lineKey, lineMessage, NO_PACKAGING_RECORD_HINT, NOT_IN_PK_HINT, packagingRecordStatus, waitsOnOverduePo } from './materialFormat';

interface MaterialTableProps {
  lines: MaterialLine[];
  today: string;
  /** Which due date drives "Days left", the status and the past-due filter */
  basis: MaterialFilterBasis;
  /** Packaging is read (Material is not "Findings"): show whether PK has a packaging need for each line */
  showPackaging: boolean;
  bucketFilter: MaterialBucketId | null;
  onClearBucket: () => void;
  /** Only lines past the due date and not started or finished */
  overdueOnly: boolean;
  onClearOverdue: () => void;
  onOpenLine: (line: MaterialLine) => void;
}

/** Drill-down: every order line (all buckets) with search and the bucket or overdue filter chosen in the summary. */
export function MaterialTable({ lines, today, basis, showPackaging, bucketFilter, onClearBucket, overdueOnly, onClearOverdue, onOpenLine }: MaterialTableProps) {
  const [search, setSearch] = useState('');
  const [visible, setVisible] = useState(TABLE_PAGE_SIZE);

  const rows = useMemo(() => {
    const q = search.trim().toUpperCase();
    return lines.filter(l => {
      if (bucketFilter && l.bucket !== bucketFilter) return false;
      if (overdueOnly && !isOpenOverdue(l)) return false;
      if (!q) return true;
      return l.ordNo.toUpperCase().includes(q) || l.itemNo.toUpperCase().includes(q) || l.custCode.toUpperCase().includes(q)
        || l.shipTo.toUpperCase().includes(q) || (l.custItem ?? '').toUpperCase().includes(q);
    });
  }, [lines, bucketFilter, overdueOnly, search]);

  const shown = rows.slice(0, visible);
  const active = bucketFilter ? MATERIAL_BUCKET_BY_ID[bucketFilter] : null;

  return (
    <div className="flex flex-col gap-2 min-h-0">
      <div className="flex flex-wrap items-center gap-3">
        <label className="relative flex items-center">
          <span className="sr-only">Search order, item, customer, ship-to or cust item</span>
          <Search size={14} aria-hidden="true" className="absolute left-2.5 text-[var(--color-text-tertiary)]" />
          <input
            type="search"
            value={search}
            onChange={e => { setSearch(e.target.value); setVisible(TABLE_PAGE_SIZE); }}
            placeholder="Order, item, customer, ship-to"
            className="h-8 w-64 pl-8 pr-2 rounded-md border border-[var(--color-border-default)] bg-[var(--color-ui-surface)] text-[var(--color-text-primary)] text-[length:var(--erp-text-body)]"
          />
        </label>
        {active && (
          <button type="button" onClick={onClearBucket} className={CHIP_CLASS}>
            {active.label} ✕
          </button>
        )}
        {overdueOnly && (
          <button type="button" onClick={onClearOverdue} className={CHIP_CLASS}>
            Past {dueLabel(basis).toLowerCase()} ✕
          </button>
        )}
        <span className="text-[length:var(--erp-text-dense)] text-[var(--color-text-tertiary)]">{fmtQty(rows.length)} order lines</span>
      </div>

      <div className="overflow-auto min-h-0">
        <table className="w-full border-collapse text-[length:var(--erp-text-body)]" style={{ minWidth: showPackaging ? 1900 : 1800 }}>
          <thead>
            <tr className="bg-[var(--color-table-header)] text-left text-[length:var(--erp-text-control)] text-[var(--color-text-primary)]">
              {['Order · Line', 'Item', 'Cust.', 'Group', 'Ship to', 'Cust item', 'Fac.', 'Qty', 'Factory due', 'Customer due', `Days left (${basis === 'customer' ? 'customer' : 'factory'})`, 'Material ready', 'Parts vs due', 'Status', 'Started', 'Finished', ...(showPackaging ? ['Packaging'] : [])].map(h => (
                <th key={h} scope="col" className={`px-3 py-2 font-bold sticky top-0 bg-[var(--color-table-header)] ${h === 'Qty' || h.startsWith('Days left') ? 'text-right' : ''}`}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((l, i) => {
              const msg = lineMessage(l);
              const def = MATERIAL_BUCKET_BY_ID[l.bucket];
              const readyText = l.readyDate
                ? (l.readyDate <= today ? 'Today' : fmtDate(l.readyDate))
                : (!l.hasRecipe || l.bucket === 'done' ? '—' : 'Unknown');
              const margin = dueMargin(l, today);
              const poLate = l.parts.some(waitsOnOverduePo);
              return (
                <tr
                  key={lineKey(l)}
                  onClick={() => onOpenLine(l)}
                  className={`cursor-pointer border-b border-[var(--color-border-light)] hover:bg-[var(--color-ui-selected)] ${i % 2 ? 'bg-[var(--color-table-row-alt)]' : ''}`}
                >
                  <td className="px-3 py-2 font-semibold text-[var(--color-text-primary)] whitespace-nowrap">
                    <span aria-hidden="true" className="inline-block w-2 h-2 rounded-full mr-2" style={{ background: def.color }} />
                    <span className="sr-only">{def.label}: </span>
                    <button type="button" onClick={e => { e.stopPropagation(); onOpenLine(l); }} className="bg-transparent border-0 p-0 font-semibold text-[var(--color-ui-interactive)] cursor-pointer hover:underline">
                      {l.ordNo} · {l.ordLineNo}
                    </button>
                  </td>
                  <td className="px-3 py-2">{l.itemNo}</td>
                  <td className="px-3 py-2">{l.custCode}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{customerGroupLabel(l.custCode)}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{l.shipTo || '—'}</td>
                  <td className="px-3 py-2 whitespace-nowrap" title={l.custItem && !l.custItemExact ? 'From another ship-to of this customer (CostDB has none for this ship-to)' : undefined}>
                    {l.custItem ? <>{l.custItem}{!l.custItemExact && <span className="text-[var(--color-text-tertiary)]"> *</span>}</> : '—'}
                  </td>
                  <td className="px-3 py-2">{l.proFac || '—'}</td>
                  <td className="px-3 py-2 text-right">{fmtQty(l.itemQty)}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{fmtDate(l.factoryDue)}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{fmtDate(l.custDue)}</td>
                  <td className="px-3 py-2 text-right whitespace-nowrap" style={{ color: l.overdue ? MATERIAL_TONE_COLOR.bad : undefined, fontWeight: l.overdue ? 700 : 400 }}>{daysLeftText(l)}</td>
                  <td className="px-3 py-2 whitespace-nowrap" style={{ color: poLate ? MATERIAL_TONE_COLOR.bad : undefined }}>
                    {readyText}{poLate ? ' (PO overdue)' : ''}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap" style={{ color: margin ? MATERIAL_TONE_COLOR[margin.tone] : undefined, fontWeight: margin?.kind === 'late' ? 700 : 400 }}>{margin ? margin.text : '—'}</td>
                  <td className="px-3 py-2" style={{ color: MATERIAL_TONE_COLOR[msg.tone] }}>{l.bucket === 'done' ? 'Started or finished' : msg.text}</td>
                  <td className="px-3 py-2">{l.started ? 'Yes' : 'No'}</td>
                  <td className="px-3 py-2">{l.finished ? 'Yes' : 'No'}</td>
                  {showPackaging && (() => {
                    const pk = packagingRecordStatus(l);
                    if (pk === 'missing') return <td className="px-3 py-2 whitespace-nowrap font-semibold" style={{ color: MATERIAL_TONE_COLOR.warn }} title={NO_PACKAGING_RECORD_HINT}>No record</td>;
                    if (pk === 'notUsed') return <td className="px-3 py-2 whitespace-nowrap text-[var(--color-text-tertiary)]" title={NOT_IN_PK_HINT}>Not in PK</td>;
                    return <td className="px-3 py-2 whitespace-nowrap">{pk === 'done' ? '—' : 'Recorded'}</td>;
                  })()}
                </tr>
              );
            })}
          </tbody>
        </table>
        {rows.length === 0 && (
          <p className="m-0 py-6 text-center text-[var(--color-text-tertiary)]">No order lines match.</p>
        )}
      </div>

      {rows.length > shown.length && (
        <button
          type="button"
          onClick={() => setVisible(v => v + TABLE_PAGE_SIZE)}
          className="self-start px-1 py-1 text-[length:var(--erp-text-control)] font-bold bg-transparent border-0 cursor-pointer text-[var(--color-ui-interactive)] hover:underline"
        >
          Show {fmtQty(Math.min(TABLE_PAGE_SIZE, rows.length - shown.length))} more ({fmtQty(rows.length - shown.length)} left)
        </button>
      )}
    </div>
  );
}
