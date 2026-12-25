import { useCallback, useEffect, useMemo, useState, type ComponentType } from 'react';
import { AlertTriangle } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import PageHeader from '../../layout/PageHeader';
import { ErpButton, ErpSegmentedControl } from '../../ui/ErpButtons';
import { BREADCRUMBS } from '../../../config/breadcrumbs';
import { PREVIEW_SCENARIOS, RUNNING_ACTIVE_STEPS, buildPreviewStatus, type PreviewScenario } from '../../../config/autoJobPreview';
import { useTopbarRefresh } from '../../../hooks/useTopbarRefresh';
import { fetchAutoJobsStatus, fetchMailPreview, runAutoJob, setSchedulerEnabled } from '../../../services/autoJobsAPI';
import type { AutoJobRunAction, AutoJobsStatus } from '../../../types/autoJobs';
import { getStoredAllowedMenus, isRouteAllowedForMenus } from '../../../utils/authRedirect';
import { ApproveDateExcelSwitch } from './ApproveDateExcelSwitch';
import { ApproveHandRun } from './ApproveHandRun';
import { AutoJobRoutineList } from './AutoJobRoutineList';
import { AutoJobsMascotBand } from './AutoJobsMascotBand';
import { AutoJobsSkeleton } from './AutoJobsSkeleton';
import { JobPanel } from './JobPanel';
import type { JobDay } from './jobStory';
import { PendingHandRun } from './PendingHandRun';
import { SalesHandRun } from './SalesHandRun';
import { SilverBahtTableSwitch } from './SilverBahtTableSwitch';
import { SilverHandRun } from './SilverHandRun';
import type { HandTabProps } from './useHandRun';

// What only some mails have, keyed by job id. A new mail works without an entry: it has the tabs Today, Mail and History.
const HAND_TABS: Record<string, ComponentType<HandTabProps>> = { silverRate: SilverHandRun, approveDate: ApproveHandRun, salesTarget: SalesHandRun, oldPending: PendingHandRun };
const SWITCHES: Record<string, ComponentType> = { silverRate: SilverBahtTableSwitch, approveDate: ApproveDateExcelSwitch };

type Source = 'live' | 'preview';
const SOURCE_OPTIONS: { value: Source; label: string }[] = [
  { value: 'live', label: 'Live' },
  { value: 'preview', label: 'Preview' },
];

const POLL_BUSY_MS = 3000; // while a job is running
const POLL_IDLE_MS = 15000;

const TEST_MAIL_PATH = '/admin/auto-jobs/test-mail';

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
 * Preview = sample data for every state a job can be in; a developer opens it with ?preview=1 (no tabs or chips otherwise).
 */
export function AutoJobsDashboard() {
  const previewAllowed = useSearchParams()[0].get('preview') === '1';
  const [chosenSource, setSource] = useState<Source>('live');
  const source: Source = previewAllowed ? chosenSource : 'live';
  const [scenario, setScenario] = useState<PreviewScenario>('sent');
  const [sampleNow, setSampleNow] = useState(() => Date.now());
  const [runningIndex, setRunningIndex] = useState(0);

  const [live, setLive] = useState<AutoJobsStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const now = useNowTick();
  // An admin whose menu permissions have Auto Jobs but not Test Mail gets no link: the route guard would only send them away
  const [canOpenTestMail] = useState(() => isRouteAllowedForMenus(TEST_MAIL_PATH, getStoredAllowedMenus()));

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
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [openedIds, setOpenedIds] = useState<string[]>([]); // their panels stay on the page, so a run that works in one goes on when another mail is opened
  const selectedJob = status?.jobs.find(j => j.id === selectedId) ?? status?.jobs[0] ?? null;
  const jobLabels = useMemo(() => Object.fromEntries((status?.jobs ?? []).map(j => [j.id, j.label])), [status]);
  const select = (jobId: string) => {
    setOpenedIds(prev => [...new Set([...prev, selectedJob?.id ?? jobId, jobId])]);
    setSelectedId(jobId);
  };

  // Run by Hand: the status is read again after it. Some mails leave no trace of a press there, so the page remembers when it sent one.
  const [sentAt, setSentAt] = useState<Record<string, number>>({});
  const run = useCallback(async (jobId: string, action: AutoJobRunAction) => {
    try {
      const result = await runAutoJob(jobId, action);
      if (result.status === 'ok' && action !== 'save') setSentAt(prev => ({ ...prev, [jobId]: Date.now() }));
      return result;
    } finally {
      setReloadTick(t => t + 1);
    }
  }, []);

  // Scheduler On/Off: saved on the backend machine; show the answer at once, then reload the status
  const changeScheduler = useCallback(async (enabled: boolean) => {
    const effective = await setSchedulerEnabled(enabled);
    setLive(prev => (prev ? { ...prev, schedulerEnabled: effective } : prev));
    setReloadTick(t => t + 1);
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

  const isLive = source === 'live';
  const showSkeleton = isLive && !live && loading;
  const reloading = isLive && loading;
  const dayOf = (jobId: string): JobDay => ({ now, schedulerEnabled: !!status?.schedulerEnabled, sentAt: isLive ? sentAt[jobId] : undefined });

  return (
    <div className="erp-page-container flex flex-col h-full bg-[var(--color-ui-canvas)]">
      <div className="no-print">
        <PageHeader breadcrumb={BREADCRUMBS.AUTO_JOBS} contentLayout="dashboard" bottomContent={previewAllowed ? filters : undefined} />
      </div>

      <div className="app-content-frame app-content-frame--dashboard app-page-content flex-1 min-h-0 overflow-auto px-2.5 pb-2.5 flex flex-col gap-3">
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
                <span><strong style={{ color: 'var(--color-warning-600)' }}>The scheduler is off on this backend:</strong> nothing is sent automatically. Use the Scheduler switch below to turn it on (on one machine only).</span>
              </p>
            )}

            <AutoJobsMascotBand status={status} now={now} onSchedulerChange={isLive ? changeScheduler : undefined} />

            <div className="autojobs-layout">
              <AutoJobRoutineList jobs={status.jobs} dayOf={dayOf} selectedId={selectedJob?.id ?? ''} busy={reloading} onSelect={select} />
              {!selectedJob && !status.configError && <p className="m-0 text-[var(--color-text-tertiary)]">No jobs are set up. Add them in backend/config/autoJobs.json.</p>}
              {status.jobs.filter(job => job === selectedJob || openedIds.includes(job.id)).map(job => {
                const Switch = SWITCHES[job.id];
                return (
                  <JobPanel
                    key={`${source}:${job.id}`}
                    job={job}
                    day={dayOf(job.id)}
                    hidden={job !== selectedJob}
                    busy={reloading}
                    history={status.history}
                    jobLabels={jobLabels}
                    testMailPath={isLive && canOpenTestMail ? `${TEST_MAIL_PATH}?job=${encodeURIComponent(job.id)}` : null}
                    Hand={isLive ? HAND_TABS[job.id] : undefined}
                    onRun={action => run(job.id, action)}
                    onPreview={isLive ? () => fetchMailPreview(job.id) : undefined}
                    options={isLive && Switch ? <Switch /> : undefined}
                  />
                );
              })}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
