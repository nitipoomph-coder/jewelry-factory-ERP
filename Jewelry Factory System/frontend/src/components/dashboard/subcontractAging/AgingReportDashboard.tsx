import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import PageHeader from '../../layout/PageHeader';
import CustomSelect from '../../ui/CustomSelect';
import { ErpButton, ErpSegmentedControl } from '../../ui/ErpButtons';
import { BREADCRUMBS } from '../../../config/breadcrumbs';
import { AGING_BUCKETS, AGING_DEFAULT_MONTHS, AGING_MONTH_OPTIONS, agingBucketOf } from '../../../config/agingBuckets';
import { useTopbarRefresh } from '../../../hooks/useTopbarRefresh';
import { fetchSubcontractAging } from '../../../services/subcontractAPI';
import type { AgingData } from '../../../types/subcontract';
import { fmtDate, fmtQty } from '../materialReadiness/materialFormat';
import { AgingLinesTable } from './AgingLinesTable';
import { AgingSkeleton } from './AgingSkeleton';
import { AgingVendorsTable } from './AgingVendorsTable';
import { fmtOpenByUnit, vendorLabel } from './agingFormat';

type ViewMode = 'lines' | 'vendors';
type DueFilter = 'all' | 'late';

const VIEW_OPTIONS: { value: ViewMode; label: string }[] = [
  { value: 'lines', label: 'Lines' },
  { value: 'vendors', label: 'Vendors' },
];
const DUE_OPTIONS: { value: DueFilter; label: string }[] = [
  { value: 'all', label: 'All open' },
  { value: 'late', label: 'Past due' },
];
const MONTH_OPTIONS = AGING_MONTH_OPTIONS.map(m => ({ value: String(m), label: `${m} months` }));

/** Aging Report: external send-document lines not yet fully received, by age since the send date. Admin only, read-only. */
export function AgingReportDashboard() {
  const [months, setMonths] = useState<string>(String(AGING_DEFAULT_MONTHS));
  const [vendor, setVendor] = useState('ALL');
  const [bucketId, setBucketId] = useState<string | null>(null);
  const [due, setDue] = useState<DueFilter>('all');
  const [view, setView] = useState<ViewMode>('lines');

  const [data, setData] = useState<AgingData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const run = async () => {
      await Promise.resolve(); // start after the effect body, so state is set outside it
      if (controller.signal.aborted) return;
      setLoading(true);
      setError(null);
      try {
        const d = await fetchSubcontractAging(Number(months), controller.signal);
        if (!controller.signal.aborted) setData(d);
      } catch (err: unknown) {
        if (!controller.signal.aborted) {
          setData(null); // never leave the previous period on screen under a changed filter
          setError(err instanceof Error ? err.message : 'Failed to load Aging Report');
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    run();
    return () => controller.abort();
  }, [months, reloadTick]);

  useTopbarRefresh(() => setReloadTick(t => t + 1), loading);

  const vendorOptions = useMemo(() => {
    const names = new Map<string, string>();
    for (const r of data?.rows ?? []) if (!names.has(r.vendorCode)) names.set(r.vendorCode, r.vendorName);
    return [
      { value: 'ALL', label: 'All vendors' },
      ...[...names.entries()]
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([code, name]) => ({ value: code, label: vendorLabel(code, name) })),
    ];
  }, [data]);

  // A vendor that left the list after a reload (or a shorter period) falls back to all vendors
  const vendorValue = vendorOptions.some(o => o.value === vendor) ? vendor : 'ALL';

  // Rows behind the summary and the age cells: vendor + due filters. Rows behind the table: also the chosen age cell.
  const scoped = useMemo(() => {
    return (data?.rows ?? []).filter(r => (vendorValue === 'ALL' || r.vendorCode === vendorValue) && (due === 'all' || r.overdueDays > 0));
  }, [data, vendorValue, due]);

  const tableRows = useMemo(() => {
    const rows = bucketId ? scoped.filter(r => agingBucketOf(r.ageDays).id === bucketId) : scoped;
    return [...rows].sort((a, b) => b.ageDays - a.ageDays || a.docNo.localeCompare(b.docNo) || a.listNo - b.listNo);
  }, [scoped, bucketId]);

  const bucketStats = useMemo(() => {
    return AGING_BUCKETS.map(b => {
      const rows = scoped.filter(r => agingBucketOf(r.ageDays).id === b.id);
      return { bucket: b, rows };
    });
  }, [scoped]);

  const summary = useMemo(() => {
    const vendors = new Set(scoped.map(r => r.vendorCode)).size;
    const pastDue = scoped.filter(r => r.overdueDays > 0).length;
    return { lines: scoped.length, vendors, pastDue, qty: fmtOpenByUnit(scoped) };
  }, [scoped]);

  const handleSelectVendor = (code: string) => {
    setVendor(code);
    setView('lines');
  };

  const refetching = loading && data !== null;
  const filtered = vendorValue !== 'ALL' || due !== 'all' || bucketId !== null;

  const filters = (
    <div className="flex flex-wrap items-center gap-2 min-w-0">
      <ErpSegmentedControl ariaLabel="Sent in the last" value={months} onChange={v => { setMonths(v); setVendor('ALL'); setBucketId(null); }} options={MONTH_OPTIONS} />
      <div style={{ width: 240 }}>
        <CustomSelect ariaLabel="Vendor" options={vendorOptions} value={vendorValue} onChange={v => setVendor(v)} />
      </div>
      <ErpSegmentedControl ariaLabel="Due filter" value={due} onChange={v => setDue(v)} options={DUE_OPTIONS} />
    </div>
  );

  return (
    <div className="erp-page-container flex flex-col h-full bg-[var(--color-ui-canvas)]">
      <div className="no-print">
        <PageHeader breadcrumb={BREADCRUMBS.AGING_REPORT} contentLayout="dashboard-wide" bottomContent={filters} />
      </div>

      <div className="app-content-frame app-content-frame--dashboard-wide app-page-content flex-1 min-h-0 overflow-auto px-2.5 pb-2.5 flex flex-col gap-3">
        {error && (
          <div role="alert" className="flex flex-wrap items-center gap-3 text-[length:var(--erp-text-body)]" style={{ color: 'var(--color-danger-600)' }}>
            <AlertTriangle size={16} aria-hidden="true" />
            <span>{error}</span>
            <ErpButton variant="secondary" size="sm" onClick={() => setReloadTick(t => t + 1)}>Try again</ErpButton>
          </div>
        )}

        {!data && loading && <AgingSkeleton />}

        {data && (
          <div className={`flex flex-col gap-3 min-h-0 ${refetching ? 'opacity-50 pointer-events-none' : ''}`} aria-busy={refetching}>
            {data.truncated && (
              <p role="status" className="m-0 flex items-start gap-2 text-[length:var(--erp-text-body)] text-[var(--color-text-primary)]">
                <AlertTriangle size={16} aria-hidden="true" className="shrink-0 mt-0.5" style={{ color: 'var(--color-warning-600)' }} />
                <span><strong style={{ color: 'var(--color-warning-600)' }}>List is cut short:</strong> choose a shorter period to see every open line.</span>
              </p>
            )}

            <p className="m-0 flex flex-wrap items-baseline gap-x-5 gap-y-1 text-[length:var(--erp-text-body)] text-[var(--color-text-secondary)]" style={{ minHeight: 20 }}>
              <span>Open lines <strong className="text-[var(--color-text-primary)]">{fmtQty(summary.lines)}</strong></span>
              <span>Open qty <strong className="text-[var(--color-text-primary)]">{summary.qty}</strong></span>
              <span>Vendors <strong className="text-[var(--color-text-primary)]">{fmtQty(summary.vendors)}</strong></span>
              <span>Past due <strong style={{ color: summary.pastDue > 0 ? 'var(--color-danger-600)' : undefined }}>{fmtQty(summary.pastDue)}</strong></span>
            </p>

            <section
              aria-label="Open lines by age since sent"
              className="grid border-y border-[var(--color-border-light)]"
              style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))' }}
            >
              {bucketStats.map(({ bucket: b, rows }) => {
                const active = bucketId === b.id;
                const share = summary.lines > 0 ? (rows.length / summary.lines) * 100 : 0;
                return (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => setBucketId(active ? null : b.id)}
                    aria-pressed={active}
                    title={`${b.label} since sent: ${fmtQty(rows.length)} open lines`}
                    className={`flex flex-col items-start gap-0.5 px-3 py-2.5 text-left border-0 border-b-[3px] cursor-pointer ${active ? 'bg-[var(--color-ui-selected)]' : 'bg-transparent hover:bg-[var(--color-ui-raised)]'}`}
                    style={{ borderBottomStyle: 'solid', borderBottomColor: b.color }}
                  >
                    <span className="text-[length:var(--erp-text-control)] font-bold text-[var(--color-text-secondary)]">{b.label}</span>
                    <span className="text-[length:var(--erp-text-kpi)] font-bold leading-tight text-[var(--color-text-primary)]">{fmtQty(rows.length)}</span>
                    <span className="text-[length:var(--erp-text-dense)] text-[var(--color-text-tertiary)]">{fmtOpenByUnit(rows)}</span>
                    <span aria-hidden="true" className="block h-1 w-full mt-1 rounded-sm bg-[var(--color-ui-raised)]">
                      <span className="block h-full rounded-sm" style={{ width: `${share}%`, background: b.color }} />
                    </span>
                  </button>
                );
              })}
            </section>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <ErpSegmentedControl ariaLabel="View" value={view} onChange={v => setView(v)} options={VIEW_OPTIONS} />
              <details className="text-[length:var(--erp-text-control)] text-[var(--color-text-secondary)]">
                <summary className="cursor-pointer list-none select-none font-bold">
                  How to read <span className="font-normal text-[var(--color-text-tertiary)]">· as of {new Date(data.asOf).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</span>
                </summary>
                <ul className="m-0 mt-2 pl-4 flex flex-col gap-1 max-w-[620px]">
                  <li>A line is open while the quantity received back is less than the quantity sent. Only external vendors are counted, not in-house staff.</li>
                  <li>Age counts from the send date. Past due compares today with the due date on the send document.</li>
                  <li>Documents sent since {fmtDate(data.from)} are included. Old partly received lines that were never closed stay in the Over 60 days cell.</li>
                </ul>
              </details>
            </div>

            {view === 'lines' ? (
              <AgingLinesTable key={`${months}|${vendorValue}|${due}|${bucketId ?? ''}`} rows={tableRows} filtered={filtered} />
            ) : (
              <AgingVendorsTable rows={tableRows} onSelectVendor={handleSelectVendor} />
            )}
          </div>
        )}
      </div>
    </div>
  );
}
