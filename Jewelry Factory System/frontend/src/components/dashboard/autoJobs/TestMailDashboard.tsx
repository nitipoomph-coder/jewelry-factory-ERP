import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import PageHeader from '../../layout/PageHeader';
import { ErpButton } from '../../ui/ErpButtons';
import { BREADCRUMBS } from '../../../config/breadcrumbs';
import { testMailNote } from '../../../config/testMailNotes';
import { useTopbarRefresh } from '../../../hooks/useTopbarRefresh';
import { fetchAutoJobsStatus } from '../../../services/autoJobsAPI';
import { fetchTestAddress, type TestAddress } from '../../../services/testMailAPI';
import type { AutoJobView, AutoJobsStatus } from '../../../types/autoJobs';
import { getErrorMessage } from '../../../utils/errors';
import { ClawdScene } from './ClawdScene';
import { TestMailAction } from './TestMailAction';
import { TestMailAddress } from './TestMailAddress';
import { TestMailJobList } from './TestMailJobList';
import { TestMailSkeleton } from './TestMailSkeleton';
import { TestMailViewer } from './TestMailViewer';
import { EMPTY_RUN } from './testMailState';
import { useTestMailRuns } from './useTestMailRuns';
import './testMail.css';

/** When the job sends by itself. The days are not in the status, so only the times are said. A test works in every case. */
function scheduleText(job: AutoJobView, schedulerEnabled: boolean): string {
  const times = job.times.join(', ');
  if (!schedulerEnabled) return 'The scheduler is off on this backend. A test still works.';
  return job.enabled ? `Schedule on: ${times} Thailand time` : `Schedule off (${times}). A test still works.`;
}

/** What the chosen mail holds and the rules of its test */
function JobNote({ job, schedulerEnabled }: { job: AutoJobView; schedulerEnabled: boolean }) {
  const note = testMailNote(job.id);
  return (
    <header className="flex flex-col gap-1 pb-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
        <h2 className="m-0 min-w-0 text-[length:var(--erp-text-section)] font-bold leading-6 break-words text-[var(--color-text-primary)]">{job.label}</h2>
        <p className="m-0 text-[length:var(--erp-text-body)] text-[var(--color-text-secondary)]">{scheduleText(job, schedulerEnabled)}</p>
      </div>
      <p className="m-0 text-[length:var(--erp-text-body)] leading-5 text-[var(--color-text-primary)]">{note.holds}</p>
      <ul className="testmail-rules m-0 pl-4 list-disc text-[length:var(--erp-text-control)] leading-[18px] text-[var(--color-text-secondary)]">
        {note.rules.map(rule => <li key={rule}>{rule}</li>)}
      </ul>
    </header>
  );
}

/**
 * Test Mail page (admin only): see how each automatic mail looks, then send it to the one test address before real readers get it.
 * The jobs come from the Auto Jobs status, so a new job is here by itself. A test mail is the real mail with real data; only the recipient changes and
 * nothing is saved. Previews are built only when asked, because each one reads the database, Kitco or the bank.
 * `?job=<id>` opens the page on that mail.
 */
export function TestMailDashboard() {
  const [params, setParams] = useSearchParams();
  const [status, setStatus] = useState<AutoJobsStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [address, setAddress] = useState<TestAddress | null>(null);
  const [addressError, setAddressError] = useState<string | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [reloadTick, setReloadTick] = useState(0);

  const applyAddress = useCallback((info: TestAddress) => {
    setAddress(info);
    setAddressError(null);
  }, []);
  const { runs, asking, now, ask, cancel, send, loadPreview } = useTestMailRuns(applyAddress);

  // One read per visit and per Refresh. A typed address, the results and the open previews stay as they are.
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const load = async () => {
      await Promise.resolve(); // start after the effect body, so state is set outside it
      if (signal.aborted) return;
      setLoading(true);
      await Promise.all([
        fetchAutoJobsStatus(signal)
          .then(value => { if (!signal.aborted) { setStatus(value); setStatusError(null); } })
          .catch((err: unknown) => { if (!signal.aborted) setStatusError(getErrorMessage(err, 'Could not read the mails')); }),
        fetchTestAddress(signal)
          .then(value => { if (!signal.aborted) applyAddress(value); })
          .catch((err: unknown) => { if (!signal.aborted) setAddressError(getErrorMessage(err, 'Could not read the test address')); }),
      ]);
      if (!signal.aborted) setLoading(false);
    };
    void load();
    return () => controller.abort();
  }, [reloadTick, applyAddress]);

  const reload = () => setReloadTick(t => t + 1);
  useTopbarRefresh(reload, loading);

  const jobs = status?.jobs ?? [];
  const job = jobs.find(j => j.id === params.get('job')) ?? jobs[0] ?? null;
  const run = job ? runs[job.id] ?? EMPTY_RUN : EMPTY_RUN;

  const select = (jobId: string) => {
    cancel(); // a question belongs to the mail that was open
    setParams({ job: jobId }, { replace: true });
  };

  return (
    <div className="erp-page-container flex flex-col h-full bg-[var(--color-ui-canvas)]">
      <div className="no-print">
        <PageHeader breadcrumb={BREADCRUMBS.TEST_MAIL} contentLayout="dashboard" />
      </div>

      <div className="app-content-frame app-content-frame--dashboard app-page-content flex-1 min-h-0 overflow-auto px-2.5 pb-2.5 flex flex-col gap-3">
        <TestMailAddress info={address} error={addressError} loading={loading} draft={draft} onDraft={setDraft} onSaved={applyAddress} onRetry={reload} />

        {!status && !statusError && <TestMailSkeleton />}
        {!status && statusError && (
          <ClawdScene failed pose="worried" color="var(--color-danger-600)" headline="Could not read the mails" detail={statusError}>
            <ErpButton loading={loading} onClick={reload}>Try Again</ErpButton>
          </ClawdScene>
        )}
        {status && statusError && (
          <div role="alert" className="flex flex-wrap items-center gap-3 text-[length:var(--erp-text-body)] text-[var(--color-danger-600)]">
            <AlertTriangle size={16} aria-hidden="true" />
            <span>{statusError}</span>
            <ErpButton size="sm" loading={loading} onClick={reload}>Try Again</ErpButton>
          </div>
        )}

        {/* The whole config file is broken: no jobs at all. One broken entry: the other mails still work */}
        {status && jobs.length === 0 && (status.configError
          ? <ClawdScene failed pose="confused" color="var(--color-danger-600)" headline="Config problem" detail={`${status.configError}. No mail can be tested until it is fixed.`} />
          : <ClawdScene pose="sleeping" color="var(--color-text-tertiary)" headline="No jobs are set up" detail="Add them in backend/config/autoJobs.json." />
        )}
        {status?.configError && jobs.length > 0 && (
          <p role="alert" className="m-0 flex items-start gap-2 text-[length:var(--erp-text-body)] text-[var(--color-text-primary)]">
            <AlertTriangle size={16} aria-hidden="true" className="shrink-0 mt-0.5 text-[var(--color-danger-600)]" />
            <span><strong className="text-[var(--color-danger-600)]">Config problem:</strong> {status.configError}. That mail is not in the list until it is fixed.</span>
          </p>
        )}

        {status && job && (
          <div className="testmail-layout">
            <TestMailJobList jobs={jobs} schedulerEnabled={status.schedulerEnabled} runs={runs} askingId={asking?.jobId ?? null} selectedId={job.id} now={now} busy={loading} onSelect={select} />
            <section aria-label={job.label} className="testmail-work">
              <JobNote job={job} schedulerEnabled={status.schedulerEnabled} />
              <TestMailAction
                key={job.id}
                jobLabel={job.label}
                run={run}
                now={now}
                askingTo={asking?.jobId === job.id ? asking.to : null}
                address={address && !addressError ? address.effective : undefined}
                unsavedAddress={draft !== null}
                beforeSend={testMailNote(job.id).beforeSend}
                onPreview={() => void loadPreview(job.id)}
                onAsk={() => void ask(job.id)}
                onSend={to => void send(job.id, to)}
                onCancel={cancel}
              />
              <TestMailViewer key={`${job.id}-mail`} run={run} />
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
