import { Fragment, useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Search } from 'lucide-react';
import { MATERIAL_TONE_COLOR, PARTS_PAGE_SIZE } from '../../../config/materialBuckets';
import { fetchPackagingStock } from '../../../services/materialForecastAPI';
import type { PackagingStockData, PackagingStockRow } from '../../../types/materialForecast';
import { SearchDetailDrawer, type DetailRef } from '../materialSearch/SearchDetailDrawer';
import { PackagingNoMinimumTable } from './PackagingNoMinimumTable';
import { PackagingOrderUseList } from './PackagingOrderUseList';
import { CHIP_CLASS, fmtDateShort, fmtQty } from './materialFormat';

const HEADERS = ['Code', 'On hand', 'Minimum', 'Issued last 90 days', 'PO open (document not closed)', 'Open orders (standard)', 'Status'];
const RIGHT = new Set([1, 2, 3]);

interface Loaded {
  data: PackagingStockData | null;
  error: string | null;
}

function statusOf(r: PackagingStockRow): { text: string; color: string; title?: string } {
  if (r.state === 'negative') return { text: 'Not verified', color: MATERIAL_TONE_COLOR.warn, title: 'More was issued than received, so the balance is not verified' };
  if (r.state === 'noRecord') return { text: 'No stock record', color: MATERIAL_TONE_COLOR.muted, title: 'PK has no stock movement for this code' };
  if (r.state === 'low') {
    if (r.poLines > 0) return { text: 'Low · PO open', color: MATERIAL_TONE_COLOR.warn, title: 'Below the minimum; a purchase line is still open' };
    return { text: 'Low · no PO', color: MATERIAL_TONE_COLOR.bad, title: 'Below the minimum and no open purchase line' };
  }
  return { text: 'OK', color: MATERIAL_TONE_COLOR.ok };
}

/**
 * Packaging stock against the minimum in the packaging master. For purchasing: it needs no per-order quantity, and it does not
 * change any order status. By default only codes in use (issued in the last 90 days) and active are listed.
 */
export function PackagingStockTable() {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [search, setSearch] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [noMin, setNoMin] = useState(false); // list the active codes in use that have no minimum instead
  const [visible, setVisible] = useState(PARTS_PAGE_SIZE);
  const [openCode, setOpenCode] = useState<string | null>(null); // row whose orders are listed
  const [stack, setStack] = useState<DetailRef[]>([]); // Search drawers opened from the order list

  useEffect(() => {
    const controller = new AbortController();
    fetchPackagingStock(controller.signal)
      .then(data => setLoaded({ data, error: null }))
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setLoaded({ data: null, error: err instanceof Error ? err.message : 'Could not read packaging stock' });
      });
    return () => controller.abort();
  }, []);

  const data = loaded?.data ?? null;
  const rows = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toUpperCase();
    return data.rows.filter(r => {
      if (r.state === 'ok') return false;
      if (!showAll && !(r.active && r.inUse)) return false;
      return !q || r.code.toUpperCase().includes(q) || r.desc.toUpperCase().includes(q) || r.type.toUpperCase().includes(q);
    });
  }, [data, search, showAll]);
  const noMinRows = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toUpperCase();
    return data.noMinRows.filter(r => !q || r.code.toUpperCase().includes(q) || r.desc.toUpperCase().includes(q) || r.type.toUpperCase().includes(q));
  }, [data, search]);
  const hidden = useMemo(() => (data ? data.rows.filter(r => r.state !== 'ok' && !(r.active && r.inUse)).length : 0), [data]);
  const shown = rows.slice(0, visible);

  if (!loaded) return <div className="h-64 rounded-sm bg-[var(--color-ui-raised)] opacity-60" aria-busy="true" />;
  if (loaded.error || !data) return <p className="m-0 py-6 text-center" style={{ color: 'var(--color-danger-600)' }}>{loaded.error}</p>;

  return (
    <div className="flex flex-col gap-2 min-h-0">
      <div className="flex flex-wrap items-center gap-3">
        <label className="relative flex items-center">
          <span className="sr-only">Search packaging code, description or type</span>
          <Search size={14} aria-hidden="true" className="absolute left-2.5 text-[var(--color-text-tertiary)]" />
          <input
            type="search"
            value={search}
            onChange={e => { setSearch(e.target.value); setVisible(PARTS_PAGE_SIZE); }}
            placeholder="Code, description or type"
            className="h-8 w-64 pl-8 pr-2 rounded-md border border-[var(--color-border-default)] bg-[var(--color-ui-surface)] text-[var(--color-text-primary)] text-[length:var(--erp-text-body)]"
          />
        </label>
        {!noMin && (
          <button
            type="button"
            aria-pressed={showAll}
            onClick={() => { setShowAll(v => !v); setVisible(PARTS_PAGE_SIZE); }}
            className={CHIP_CLASS}
            style={showAll ? { background: 'var(--color-ui-selected)', borderColor: 'var(--color-ui-interactive)' } : undefined}
          >
            Include unused and inactive ({fmtQty(hidden)})
          </button>
        )}
        <button
          type="button"
          aria-pressed={noMin}
          onClick={() => setNoMin(v => !v)}
          className={CHIP_CLASS}
          style={noMin ? { background: 'var(--color-ui-selected)', borderColor: 'var(--color-ui-interactive)' } : undefined}
          title="Active codes issued in the last 90 days that have no minimum, so the list cannot watch them"
        >
          In use, no minimum ({fmtQty(data.noMinRows.length)})
        </button>
        <span className="text-[length:var(--erp-text-dense)] text-[var(--color-text-tertiary)]">
          {noMin ? `${fmtQty(noMinRows.length)} codes in use without a minimum` : `${fmtQty(rows.length)} codes below the minimum`}
        </span>
      </div>

      {noMin ? (
        <PackagingNoMinimumTable rows={noMinRows} searching={search.trim() !== ''} />
      ) : (
        <>
          <div className="overflow-auto min-h-0">
            <table className="w-full border-collapse text-[length:var(--erp-text-body)]" style={{ minWidth: 1000 }}>
              <thead>
                <tr className="bg-[var(--color-table-header)] text-left text-[length:var(--erp-text-control)] text-[var(--color-text-primary)]">
                  {HEADERS.map((h, i) => (
                    <th key={h} scope="col" className={`px-3 py-2 font-bold sticky top-0 bg-[var(--color-table-header)] ${RIGHT.has(i) ? 'text-right' : ''}`}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.map((r, i) => {
                  const st = statusOf(r);
                  const unit = r.unit ? <span className="text-[var(--color-text-tertiary)]"> {r.unit.toLowerCase()}</span> : null;
                  const expanded = openCode === r.code;
                  return (
                    <Fragment key={r.code}>
                      <tr className={`border-b border-[var(--color-border-light)] align-top ${i % 2 ? 'bg-[var(--color-table-row-alt)]' : ''}`}>
                        <td className="px-3 py-2">
                          <span className="font-semibold text-[var(--color-text-primary)]">{r.code}</span>
                          {!r.active && <span className="ml-1.5 text-[length:var(--erp-text-dense)] text-[var(--color-text-tertiary)]">inactive</span>}
                          <div className="max-w-[320px] line-clamp-2 break-words text-[length:var(--erp-text-dense)] text-[var(--color-text-tertiary)]" title={r.desc}>{r.type}{r.desc && r.desc !== r.type ? ` · ${r.desc}` : ''}</div>
                        </td>
                        <td className="px-3 py-2 text-right whitespace-nowrap">{r.balance == null ? '—' : <>{fmtQty(r.balance)}{unit}</>}</td>
                        <td className="px-3 py-2 text-right whitespace-nowrap">{fmtQty(r.minStock)}</td>
                        <td className="px-3 py-2 text-right whitespace-nowrap" title={r.lastOut ? `Last issue ${fmtDateShort(r.lastOut)}` : undefined}>{r.recentOut > 0 ? fmtQty(r.recentOut) : '—'}</td>
                        <td className="px-3 py-2">
                          {r.poLines > 0 ? (
                            <>
                              {fmtQty(r.poQty)}{unit}
                              {r.poNextDue && <span className="text-[var(--color-text-tertiary)]"> · due {fmtDateShort(r.poNextDue)}</span>}
                              <div className="text-[length:var(--erp-text-dense)] text-[var(--color-text-tertiary)]">
                                {r.poDocs.join(', ')}{r.poDocsMore ? ' …' : ''}
                                {r.poOverdueLines > 0 && <span className="font-semibold" style={{ color: MATERIAL_TONE_COLOR.warn }}> · {r.poOverdueLines} past due date</span>}
                              </div>
                            </>
                          ) : '—'}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          {r.orders > 0 ? (
                            <button
                              type="button"
                              aria-expanded={expanded}
                              aria-label={`${fmtQty(r.orders)} open ${r.orders === 1 ? 'order' : 'orders'} for ${r.code}, ${expanded ? 'hide' : 'show'} list`}
                              onClick={() => setOpenCode(expanded ? null : r.code)}
                              className="inline-flex items-center gap-1 p-0 bg-transparent border-0 cursor-pointer font-semibold text-[var(--color-ui-interactive)] hover:underline"
                              title="Open orders whose standard packaging list holds this code. Reference only: not the quantity needed."
                            >
                              {expanded ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
                              {fmtQty(r.orders)}
                            </button>
                          ) : <span title="No open order was found; the standard covers only part of the items">—</span>}
                          {r.orders > 0 && r.overdueOrders > 0 && (
                            <div className="text-[length:var(--erp-text-dense)] font-semibold" style={{ color: MATERIAL_TONE_COLOR.warn }}>{fmtQty(r.overdueOrders)} past due</div>
                          )}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap font-semibold" style={{ color: st.color }} title={st.title}>{st.text}</td>
                      </tr>
                      {expanded && (
                        <tr className="border-b border-[var(--color-border-light)]">
                          <td colSpan={HEADERS.length} className="px-3">
                            <PackagingOrderUseList
                              code={r.code}
                              onOpenOrder={id => setStack([{ kind: 'order', id }])}
                              onOpenItem={id => setStack([{ kind: 'item', id }])}
                            />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
            {rows.length === 0 && (
              <p className="m-0 py-6 text-center text-[var(--color-text-tertiary)]">
                {search.trim() ? 'No code matches the search.' : showAll ? 'No code is below its minimum.' : 'No active code in use is below its minimum.'}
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
      )}

      <details className="text-[length:var(--erp-text-dense)] text-[var(--color-text-tertiary)]">
        <summary className="cursor-pointer select-none font-bold">How to read this list</summary>
        <ul className="m-0 mt-1 pl-4 flex flex-col gap-1 max-w-[760px]">
          <li>Only the {fmtQty(data.rows.length)} codes that have a minimum in the packaging master are checked ({fmtQty(data.counts.noRecord)} have no stock record).</li>
          <li>Balance = received minus issued.</li>
          <li>In use, no minimum = active codes issued in the last {data.recentDays} days that have no minimum in the packaging master, so this list cannot watch them. The minimum is set in the Item Cost program.</li>
          <li>A PK purchase line has no received quantity: it counts as open while its document is not closed and the tracking shows no arrival (lines from the last {data.poLookbackDays} days).</li>
          <li>Open orders = orders not closed and not finished whose standard packaging list (per item and ship-to) holds the code. The standard covers only part of the items, so &quot;—&quot; does not prove that no order uses the code.</li>
          <li>This list does not change any order status.</li>
        </ul>
      </details>
      {stack.length > 0 && (
        <SearchDetailDrawer
          stack={stack}
          onOpen={ref => setStack(st => [...st, ref])}
          onBack={() => setStack(st => st.slice(0, -1))}
          onClose={() => setStack([])}
        />
      )}
    </div>
  );
}
