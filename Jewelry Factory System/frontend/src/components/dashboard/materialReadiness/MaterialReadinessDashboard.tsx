import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import PageHeader from '../../layout/PageHeader';
import CustomSelect from '../../ui/CustomSelect';
import { ErpButton, ErpSegmentedControl } from '../../ui/ErpButtons';
import { BREADCRUMBS } from '../../../config/breadcrumbs';
import { useTopbarRefresh } from '../../../hooks/useTopbarRefresh';
import { ALL_GROUPS, getCustomerGroupId } from '../../../config/customerGroups';
import {
  FD_ISSUE_NOTE_MAX_STARTED_SHARE,
  FD_ISSUE_NOTE_MIN_LINES,
  MATERIAL_BUCKETS,
  NEAR_DUE_DEFAULT_DAYS,
} from '../../../config/materialBuckets';
import { fetchMaterialForecast } from '../../../services/materialForecastAPI';
import type {
  MaterialBucketId,
  MaterialFilterBasis,
  MaterialFilterFactory,
  MaterialFilterMaterial,
  MaterialForecastData,
  MaterialLine,
  MaterialPart,
} from '../../../types/materialForecast';
import { MaterialBoard } from './MaterialBoard';
import { MaterialKpiStrip } from './MaterialKpiStrip';
import { MaterialPartDrawer } from './MaterialPartDrawer';
import { MaterialPartsView } from './MaterialPartsView';
import { MaterialLineDrawer } from './MaterialLineDrawer';
import { MaterialReadinessSkeleton } from './MaterialReadinessSkeleton';
import { MaterialTable } from './MaterialTable';
import { MaterialTimeline } from './MaterialTimeline';
import { addDaysYmd, dueLabel, dueMargin, fmtQty, isOpenOverdue, lacksPackagingRecord, localYmd, packagingNotInPk, remainingQty } from './materialFormat';

type ViewMode = 'board' | 'timeline' | 'table' | 'parts';

const BASIS_OPTIONS: { value: MaterialFilterBasis; label: string }[] = [
  { value: 'factory', label: 'Factory due' },
  { value: 'customer', label: 'Customer due' },
];
const FACTORY_OPTIONS: { value: MaterialFilterFactory; label: string }[] = [
  { value: 'ALL', label: 'All Factory' },
  { value: 'CLL', label: 'CLL' },
  { value: 'FBE', label: 'FBE' },
];
const MATERIAL_OPTIONS: { value: MaterialFilterMaterial; label: string }[] = [
  { value: 'both', label: 'Both' },
  { value: 'findings', label: 'Findings' },
  { value: 'packaging', label: 'Packaging' },
];
const VIEW_OPTIONS: { value: ViewMode; label: string }[] = [
  { value: 'board', label: 'Board' },
  { value: 'timeline', label: 'Timeline' },
  { value: 'table', label: 'Table' },
  { value: 'parts', label: 'Parts' },
];
const GROUP_OPTIONS = [
  { value: 'ALL', label: 'All Customer' },
  ...ALL_GROUPS.map(g => ({ value: g.id, label: g.label })),
];

const BOARD_BUCKET_IDS = new Set<MaterialBucketId>(MATERIAL_BUCKETS.filter(b => b.onBoard).map(b => b.id));

const FIELD_CLASS =
  'h-8 rounded-md border border-[var(--color-border-default)] bg-[var(--color-ui-surface)] px-2 text-[length:var(--erp-text-body)] text-[var(--color-text-primary)]';

export function MaterialReadinessDashboard() {
  const today = useMemo(() => localYmd(), []);

  const [dateFrom, setDateFrom] = useState(() => addDaysYmd(today, -30));
  const [dateTo, setDateTo] = useState(() => addDaysYmd(today, 90));
  // Which due date drives the page. Factory is the default (it is on average 9 days earlier than the customer date);
  // kept in page state only, so nobody opens the page on Customer by surprise (docs/modules/material-forecast.md §4.3)
  const [dateBasis, setDateBasis] = useState<MaterialFilterBasis>('factory');
  const [factory, setFactory] = useState<MaterialFilterFactory>('ALL');
  const [material, setMaterial] = useState<MaterialFilterMaterial>('both');
  const [nearDueDays, setNearDueDays] = useState(NEAR_DUE_DEFAULT_DAYS);
  const [nearDueDraft, setNearDueDraft] = useState(String(NEAR_DUE_DEFAULT_DAYS));
  const [group, setGroup] = useState('ALL');
  const [view, setView] = useState<ViewMode>('board');
  const [bucketFilter, setBucketFilter] = useState<MaterialBucketId | null>(null);
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [selected, setSelected] = useState<MaterialLine | null>(null);
  // Part drawer: stays open under a line drawer, so closing the line returns to the part
  const [selectedPart, setSelectedPart] = useState<MaterialPart | null>(null);

  const [data, setData] = useState<MaterialForecastData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  // Server-side filters: refetch. The customer group is applied in the browser (config/customerGroups.ts).
  useEffect(() => {
    if (!dateFrom || !dateTo || dateFrom > dateTo) return;
    const controller = new AbortController();
    const run = async () => {
      await Promise.resolve(); // start after the effect body, so state is set outside it
      if (controller.signal.aborted) return;
      setLoading(true);
      setError(null);
      try {
        const d = await fetchMaterialForecast({ dateFrom, dateTo, dateBasis, factory, material, nearDueDays }, controller.signal);
        if (!controller.signal.aborted) setData(d);
      } catch (err: unknown) {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Failed to load Material Readiness');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    run();
    return () => controller.abort();
  }, [dateFrom, dateTo, dateBasis, factory, material, nearDueDays, reloadTick]);

  // Refresh lives in the Global Topbar, like the other dashboards
  useTopbarRefresh(() => setReloadTick(t => t + 1), loading);

  const lines = useMemo(() => {
    if (!data) return [];
    if (group === 'ALL') return data.lines;
    return data.lines.filter(l => getCustomerGroupId(l.custCode) === group);
  }, [data, group]);

  // Lines whose parts arrive after the due date (or have no known arrival): the number executives chase
  const dueRisk = useMemo(() => {
    const r = { late: 0, latePcs: 0, noPo: 0, noPoPcs: 0, poOverdue: 0, poOverduePcs: 0 };
    if (!data) return r;
    for (const l of lines) {
      const m = dueMargin(l, data.today);
      const pcs = Math.max(l.itemQty - l.finishQty, 0);
      if (m?.kind === 'late') { r.late += 1; r.latePcs += pcs; }
      else if (m?.kind === 'noPo') { r.noPo += 1; r.noPoPcs += pcs; }
      else if (m?.kind === 'poOverdue') { r.poOverdue += 1; r.poOverduePcs += pcs; }
    }
    return r;
  }, [lines, data]);

  // Lines already past the due date and not started or finished (shown whatever the From date)
  const pastDue = useMemo(() => {
    const r = { lines: 0, pcs: 0 };
    for (const l of lines) {
      if (!isOpenOverdue(l)) continue;
      r.lines += 1;
      r.pcs += remainingQty(l);
    }
    return r;
  }, [lines]);

  const boardLines = useMemo(() => lines.filter(l => BOARD_BUCKET_IDS.has(l.bucket)), [lines]);

  // The table shows one summary filter at a time: a bucket or the past-due lines
  const handleSelectBucket = useCallback((b: MaterialBucketId | null) => {
    setBucketFilter(b);
    setOverdueOnly(false);
    if (b) setView('table');
  }, []);

  const handleShowAll = useCallback((b: MaterialBucketId) => {
    setBucketFilter(b);
    setOverdueOnly(false);
    setView('table');
  }, []);

  const handleShowPastDue = useCallback(() => {
    setBucketFilter(null);
    setOverdueOnly(true);
    setView('table');
  }, []);

  const handleCloseDrawer = useCallback(() => setSelected(null), []);
  const handleClosePartDrawer = useCallback(() => setSelectedPart(null), []);

  // Near-due days apply on blur or Enter, so typing does not refetch on every key
  const commitNearDue = () => {
    const n = Number(nearDueDraft);
    const next = nearDueDraft.trim() === '' || !Number.isFinite(n) ? nearDueDays : Math.min(Math.max(Math.round(n), 0), 365);
    setNearDueDays(next);
    setNearDueDraft(String(next));
  };

  const fdIssueNote = useMemo(() => {
    if (!data) return null;
    const withRecipe = data.lines.filter(l => l.hasRecipe);
    if (withRecipe.length < FD_ISSUE_NOTE_MIN_LINES) return null;
    const started = withRecipe.filter(l => l.started).length;
    return started / withRecipe.length < FD_ISSUE_NOTE_MAX_STARTED_SHARE ? { started, total: withRecipe.length } : null;
  }, [data]);

  // Packaging is read unless the data on screen was loaded with Material = Findings
  const showPackaging = data !== null && data.params.material !== 'findings';

  const notes: string[] = [];
  if (data) {
    if (data.summary.noBaselinePartsInUse > 0) notes.push(`${fmtQty(data.summary.noBaselinePartsInUse)} parts in use have a stock figure that is not verified.`);
    if (data.notes.packagingApproximate) notes.push('Packaging figures are approximate.');
    if (showPackaging) {
      const noRecord = lines.filter(lacksPackagingRecord).length;
      if (noRecord > 0) notes.push(`${fmtQty(noRecord)} customer order lines (BBC) have no packaging need in PK yet, so their packaging is not checked.`);
      const notInPk = lines.filter(packagingNotInPk).length;
      if (notInPk > 0) notes.push(`${fmtQty(notInPk)} lines are other order types (sample, extra, return and so on): PK is not used for them, so their packaging is not checked.`);
    }
  }

  // Wording follows the data on screen (not the control), so labels never disagree with the numbers during a refetch
  const dueName = dueLabel(data?.params.dateBasis ?? dateBasis).toLowerCase();

  // The four risk figures above the views: a short label and the line count; pieces and the full wording are in the tooltip
  const riskFigures = !data ? [] : [
    { label: 'Past due', lines: pastDue.lines, pcs: pastDue.pcs, tone: 'bad' as const, hint: `are past the ${dueName} date`, onClick: handleShowPastDue },
    { label: 'Parts arrive late', lines: dueRisk.late, pcs: dueRisk.latePcs, tone: 'bad' as const, hint: `get their parts after the ${dueName} date`, onClick: undefined },
    { label: 'PO overdue', lines: dueRisk.poOverdue, pcs: dueRisk.poOverduePcs, tone: 'bad' as const, hint: 'wait for a PO that is overdue', onClick: undefined },
    { label: 'No PO', lines: dueRisk.noPo, pcs: dueRisk.noPoPcs, tone: 'warn' as const, hint: 'are missing parts that have no PO', onClick: undefined },
  ].filter(f => f.lines > 0);

  const dateInvalid = !dateFrom || !dateTo || dateFrom > dateTo;
  const refetching = loading && data !== null;

  const filters = (
    <div className="flex flex-wrap items-center gap-2 min-w-0">
      <ErpSegmentedControl ariaLabel="Due date basis" value={dateBasis} onChange={v => setDateBasis(v)} options={BASIS_OPTIONS} />
      <label className="flex items-center gap-1.5 text-[length:var(--erp-text-control)] font-bold text-[var(--color-text-secondary)]">
        <span className="sr-only">From</span>
        <input type="date" value={dateFrom} max={dateTo} onChange={e => setDateFrom(e.target.value)} aria-label="From date" className={FIELD_CLASS} />
      </label>
      <span aria-hidden="true" className="text-[var(--color-text-tertiary)]">–</span>
      <label className="flex items-center gap-1.5">
        <span className="sr-only">To</span>
        <input type="date" value={dateTo} min={dateFrom} onChange={e => setDateTo(e.target.value)} aria-label="To date" className={FIELD_CLASS} />
      </label>
      <ErpSegmentedControl ariaLabel="Factory" value={factory} onChange={v => setFactory(v)} options={FACTORY_OPTIONS} />
      <div style={{ width: 160 }}>
        <CustomSelect ariaLabel="Customer group" options={GROUP_OPTIONS} value={group} onChange={v => setGroup(v)} />
      </div>
      <ErpSegmentedControl ariaLabel="Material" value={material} onChange={v => setMaterial(v)} options={MATERIAL_OPTIONS} />
      <label className="flex items-center gap-1.5 text-[length:var(--erp-text-control)] font-bold text-[var(--color-text-secondary)]">
        Near due
        <input
          type="number"
          min={0}
          max={365}
          value={nearDueDraft}
          onChange={e => setNearDueDraft(e.target.value)}
          onBlur={commitNearDue}
          onKeyDown={e => { if (e.key === 'Enter') commitNearDue(); }}
          className={`${FIELD_CLASS} w-16`}
          aria-label="Near due days"
        />
        days
      </label>
    </div>
  );

  return (
    <div className="erp-page-container flex flex-col h-full bg-[var(--color-ui-canvas)]">
      <div className="no-print">
        <PageHeader
          breadcrumb={BREADCRUMBS.MATERIAL_READINESS}
          contentLayout="dashboard-wide"
          bottomContent={filters}
        />
      </div>

      <div className="app-content-frame app-content-frame--dashboard-wide app-page-content flex-1 min-h-0 overflow-auto px-2.5 pb-2.5 flex flex-col gap-3">
        {dateInvalid && (
          <p role="alert" className="m-0 text-[length:var(--erp-text-body)]" style={{ color: 'var(--color-danger-600)' }}>
            Choose a From date that is on or before the To date.
          </p>
        )}

        {error && (
          <div role="alert" className="flex flex-wrap items-center gap-3 text-[length:var(--erp-text-body)]" style={{ color: 'var(--color-danger-600)' }}>
            <AlertTriangle size={16} aria-hidden="true" />
            <span>{error}</span>
            <ErpButton variant="secondary" size="sm" onClick={() => setReloadTick(t => t + 1)}>Try again</ErpButton>
          </div>
        )}

        {!data && loading && <MaterialReadinessSkeleton />}

        {data && (
          <div
            className={`flex flex-col gap-3 min-h-0 ${refetching ? 'opacity-50 pointer-events-none' : ''}`}
            aria-busy={refetching}
          >
            {/* Visible on top while FD issue records are missing; disappears by itself (config/materialBuckets.ts) */}
            {fdIssueNote && (
              <p role="status" className="m-0 flex items-start gap-2 pb-2 border-b border-[var(--color-border-light)] text-[length:var(--erp-text-body)] text-[var(--color-text-primary)]">
                <AlertTriangle size={16} aria-hidden="true" className="shrink-0 mt-0.5" style={{ color: 'var(--color-warning-600)' }} />
                <span>
                  <strong style={{ color: 'var(--color-warning-600)' }}>Numbers are provisional:</strong>{' '}
                  only {fmtQty(fdIssueNote.started)} of {fmtQty(fdIssueNote.total)} recipe lines are marked as started in FD. See Data notes.
                </span>
              </p>
            )}

            <MaterialKpiStrip lines={lines} activeBucket={bucketFilter} onSelect={handleSelectBucket} />

            <p className="m-0 flex flex-wrap items-baseline gap-x-5 gap-y-1 text-[length:var(--erp-text-body)] text-[var(--color-text-secondary)]" style={{ minHeight: 20 }}>
              {riskFigures.length === 0 ? (
                'No order line is past due or held up by late parts.'
              ) : (
                <>
                  <span className="text-[var(--color-text-tertiary)]">Lines</span>
                  {riskFigures.map(f => {
                    const color = f.tone === 'bad' ? 'var(--color-danger-600)' : 'var(--color-warning-600)';
                    const title = `${fmtQty(f.lines)} lines (${fmtQty(f.pcs)} pcs) ${f.hint}`;
                    return f.onClick ? (
                      <button key={f.label} type="button" onClick={f.onClick} title={`${title}. Click to show them.`} className="bg-transparent border-0 p-0 cursor-pointer hover:underline text-[length:inherit] text-[var(--color-text-secondary)]">
                        {f.label} <strong style={{ color }}>{fmtQty(f.lines)}</strong>
                      </button>
                    ) : (
                      <span key={f.label} title={title}>{f.label} <strong style={{ color }}>{fmtQty(f.lines)}</strong></span>
                    );
                  })}
                </>
              )}
            </p>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <ErpSegmentedControl ariaLabel="View" value={view} onChange={v => setView(v)} options={VIEW_OPTIONS} />
              <details className="text-[length:var(--erp-text-control)] text-[var(--color-text-secondary)]">
                <summary className="flex items-center gap-1.5 cursor-pointer list-none select-none">
                  <AlertTriangle size={13} aria-hidden="true" style={{ color: notes.length > 0 ? 'var(--color-warning-600)' : undefined }} />
                  <span className="font-bold">Data notes{notes.length > 0 ? ` (${notes.length})` : ''}</span>
                  <span className="text-[var(--color-text-tertiary)]">· {fmtQty(lines.length)} lines · as of {new Date(data.asOf).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</span>
                </summary>
                <ul className="m-0 mt-2 pl-4 flex flex-col gap-1 max-w-[620px]">
                  {fdIssueNote && <li>FD issue records are incomplete, so orders already in production may show as ready or short, and stock may look higher than it is.</li>}
                  {notes.map(n => <li key={n}>{n}</li>)}
                  <li>Urgency uses the {dueName} date. &quot;Due soon&quot; means within {data.params.nearDueDays} days.</li>
                  <li>Lines past the {dueName} date that have a findings recipe are always included, whatever the From date.</li>
                  <li>A PO whose date has passed is not counted as arriving.</li>
                </ul>
              </details>
            </div>

            {view === 'board' && <MaterialBoard lines={boardLines} today={data.today} onOpenLine={setSelected} onShowAll={handleShowAll} />}
            {view === 'timeline' && <MaterialTimeline lines={boardLines} today={data.today} basis={data.params.dateBasis} onOpenLine={setSelected} />}
            {view === 'parts' && <MaterialPartsView parts={data.parts} lines={lines} onOpenPart={setSelectedPart} />}
            {view === 'table' && (
              <MaterialTable
                lines={lines}
                today={data.today}
                basis={data.params.dateBasis}
                showPackaging={showPackaging}
                bucketFilter={bucketFilter}
                onClearBucket={() => setBucketFilter(null)}
                overdueOnly={overdueOnly}
                onClearOverdue={() => setOverdueOnly(false)}
                onOpenLine={setSelected}
              />
            )}
          </div>
        )}
      </div>

      {selectedPart && data && (
        <MaterialPartDrawer
          part={selectedPart}
          lines={lines}
          basis={data.params.dateBasis}
          suspended={selected !== null}
          onOpenLine={setSelected}
          onClose={handleClosePartDrawer}
        />
      )}
      {selected && data && <MaterialLineDrawer line={selected} today={data.today} basis={data.params.dateBasis} showPackaging={showPackaging} onClose={handleCloseDrawer} />}
    </div>
  );
}
