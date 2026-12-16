import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import PageHeader from '../../layout/PageHeader';
import { ErpButton, ErpSegmentedControl } from '../../ui/ErpButtons';
import { BREADCRUMBS } from '../../../config/breadcrumbs';
import { PREVIEW_SCENARIOS, RUNNING_ACTIVE_STEPS, buildPreviewStatus, type PreviewScenario } from '../../../config/autoJobPreview';
import { useTopbarRefresh } from '../../../hooks/useTopbarRefresh';
import { fetchAutoJobsStatus, sendAutoJobTest } from '../../../services/autoJobsAPI';
import type { AutoJobsStatus } from '../../../types/autoJobs';
import { AutoJobCard } from './AutoJobCard';
import { AutoJobHistoryTable } from './AutoJobHistoryTable';
import { AutoJobsSkeleton } from './AutoJobsSkeleton';
import { fmtThaiTime } from './autoJobFormat';

type Source = 'live' | 'preview';
const SOURCE_OPTIONS: { value: Source; label: string }[] = [
  { value: 'live', label: 'Live' },
  { value: 'preview', label: 'Preview' },
];

const POLL_BUSY_MS = 3000; // while a job is running
const POLL_IDLE_MS = 15000;

/** Ticks once a second so countdowns and the Thai clock move. */
function useNowTick(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  return now;
}

/**
 * Auto Jobs status page (admin only). Live = the scheduler's saved state from the backend (no database).
 * Preview = sample data for every state a job can be in.
 */
export function AutoJobsDashboard() {
  const [source, setSource] = useState<Source>('live');
  const [scenario, setScenario] = useState<PreviewScenario>('sent');
  const [sampleNow, setSampleNow] = useState(() => Date.now());
  const [runningIndex, setRunningIndex] = useState(0);

  const [live, setLive] = useState<AutoJobsStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const now = useNowTick();

  // Live data: one load per refresh, then a quiet poll (faster while a job runs)
  const anyRunning = live?.jobs.some(j => j.status === 'running') ?? false;
  useEffect(() => {
    if (source !== 'live') return;
    const controller = new AbortController();
    const load = async (first: boolean) => {
      if (first) {
        await Promise.resolve(); // start after the effect body, so state is set outside it
        if (controller.signal.aborted) return;
        setLoading(true);
      }
      try {
        const data = await fetchAutoJobsStatus(controller.signal);
        if (controller.signal.aborted) return;
        setLive(data);
        setError(null);
      } catch (err: unknown) {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : 'Failed to load Auto Jobs');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    void load(true);
    const id = setInterval(() => void load(false), anyRunning ? POLL_BUSY_MS : POLL_IDLE_MS);
    return () => {
      controller.abort();
      clearInterval(id);
    };
  }, [source, reloadTick, anyRunning]);

  useTopbarRefresh(() => setReloadTick(t => t + 1), loading, source !== 'live');

  // The preview "Running" state walks through its steps so the motion can be seen
  useEffect(() => {
    if (source !== 'preview' || scenario !== 'running') return;
    const id = setInterval(() => setRunningIndex(i => (i + 1) % RUNNING_ACTIVE_STEPS.length), 2500);
    return () => clearInterval(id);
  }, [source, scenario]);

  const activeStep = RUNNING_ACTIVE_STEPS[runningIndex % RUNNING_ACTIVE_STEPS.length];
  const preview = useMemo(() => buildPreviewStatus(scenario, sampleNow, activeStep), [scenario, sampleNow, activeStep]);

  const status = source === 'live' ? live : preview;
  const jobLabels = useMemo(() => Object.fromEntries((status?.jobs ?? []).map(j => [j.id, j.label])), [status]);

  const handleTest = useCallback(async (jobId: string) => {
    const message = await sendAutoJobTest(jobId);
    setReloadTick(t => t + 1);
    return message;
  }, []);

  const filters = (
    <div className="flex flex-wrap items-center gap-2 min-w-0">
      <ErpSegmentedControl ariaLabel="Data source" value={source} onChange={v => setSource(v)} options={SOURCE_OPTIONS} />
      {source === 'preview' && (
        <>
          <span className="text-[length:var(--erp-text-control)] font-semibold text-[var(--color-text-secondary)]">State</span>
          <ErpSegmentedControl
            ariaLabel="Preview state"
            value={scenario}
            onChange={v => { setScenario(v); setSampleNow(Date.now()); setRunningIndex(0); }}
            options={PREVIEW_SCENARIOS}
          />
        </>
      )}
    </div>
  );

  const showSkeleton = source === 'live' && !live && loading;

  return (
    <div className="erp-page-container flex flex-col h-full bg-[var(--color-ui-canvas)]">
      <div className="no-print">
        <PageHeader breadcrumb={BREADCRUMBS.AUTO_JOBS} contentLayout="dashboard" bottomContent={filters} />
      </div>

      <div className="app-content-frame app-content-frame--dashboard app-page-content flex-1 min-h-0 overflow-auto px-2.5 pb-2.5 flex flex-col gap-4">
        {source === 'preview' && (
          <p role="status" className="m-0 text-[length:var(--erp-text-body)] text-[var(--color-text-primary)]">
            <strong style={{ color: 'var(--color-warning-600)' }}>Preview:</strong> sample data, not the live scheduler. Pick a state above to see how the page looks.
          </p>
        )}

        {source === 'live' && error && (
          <div role="alert" className="flex flex-wrap items-center gap-3 text-[length:var(--erp-text-body)]" style={{ color: 'var(--color-danger-600)' }}>
            <AlertTriangle size={16} aria-hidden="true" />
            <span>{error}</span>
            <ErpButton variant="secondary" size="sm" onClick={() => setReloadTick(t => t + 1)}>Try again</ErpButton>
          </div>
        )}

        {showSkeleton && <AutoJobsSkeleton />}

        {status && (
          <>
            {status.configError && (
              <p role="alert" className="m-0 flex items-start gap-2 text-[length:var(--erp-text-body)] text-[var(--color-text-primary)]">
                <AlertTriangle size={16} aria-hidden="true" className="shrink-0 mt-0.5" style={{ color: 'var(--color-danger-600)' }} />
                <span><strong style={{ color: 'var(--color-danger-600)' }}>Config problem:</strong> {status.configError}. Jobs with a problem do not run until it is fixed.</span>
              </p>
            )}

            {source === 'live' && !status.schedulerEnabled && (
              <p role="status" className="m-0 flex items-start gap-2 text-[length:var(--erp-text-body)] text-[var(--color-text-primary)]">
                <AlertTriangle size={16} aria-hidden="true" className="shrink-0 mt-0.5" style={{ color: 'var(--color-warning-600)' }} />
                <span><strong style={{ color: 'var(--color-warning-600)' }}>The scheduler is off on this backend:</strong> nothing is sent automatically. Set AUTO_JOBS_ENABLED=true in the backend .env and restart it (on one machine only).</span>
              </p>
            )}

            <p className="m-0 flex flex-wrap items-baseline gap-x-5 gap-y-1 text-[length:var(--erp-text-body)] text-[var(--color-text-secondary)]" style={{ minHeight: 20 }}>
              <span>Scheduler <strong style={{ color: status.schedulerEnabled ? 'var(--color-success-600)' : 'var(--color-danger-600)' }}>{status.schedulerEnabled ? 'On' : 'Off'}</strong></span>
              <span>Thailand time <strong className="text-[var(--color-text-primary)]">{fmtThaiTime(now)}</strong></span>
              <span>Jobs <strong className="text-[var(--color-text-primary)]">{status.jobs.length}</strong></span>
            </p>

            <div className={`flex flex-col gap-6 ${source === 'live' && loading ? 'opacity-50 pointer-events-none' : ''}`} aria-busy={source === 'live' && loading}>
              {status.jobs.map(job => (
                <AutoJobCard key={job.id} job={job} now={now} onTest={source === 'live' ? handleTest : undefined} />
              ))}
              {status.jobs.length === 0 && (
                <p className="m-0 text-[var(--color-text-tertiary)]">No jobs are set up. Add them in backend/config/autoJobs.json.</p>
              )}
            </div>

            <AutoJobHistoryTable rows={status.history} jobLabels={jobLabels} />
          </>
        )}
      </div>
    </div>
  );
}
