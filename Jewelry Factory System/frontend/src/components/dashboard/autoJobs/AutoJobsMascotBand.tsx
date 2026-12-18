import type { AutoJobsStatus } from '../../../types/autoJobs';
import { TODAY_STATUS_META, fmtThaiTime } from './autoJobFormat';
import { ClawdMascot } from './ClawdMascot';
import { SchedulerSwitch } from './SchedulerSwitch';
import { POSE_BY_STATUS, mascotLine } from './mascotSpeech';
import './autoJobs.css';

interface AutoJobsMascotBandProps {
  status: AutoJobsStatus;
  /** Current time (epoch ms), ticked by the page so the Thai clock moves */
  now: number;
  /** Saves the Scheduler On/Off switch. Left out in the preview, where the state is shown as text only. */
  onSchedulerChange?: (enabled: boolean) => Promise<void>;
}

/** Top of the page, one flat row: one Clawd per run of today (each in the pose of its own status, with its time and job name), one sentence on what is sent or saved today, and the facts at the right. */
export function AutoJobsMascotBand({ status, now, onSchedulerChange }: AutoJobsMascotBandProps) {
  const line = mascotLine(status.jobs, status.schedulerEnabled);

  return (
    <section aria-label="Auto Jobs summary" className="autojobs-band flex flex-wrap items-center gap-x-4 gap-y-2 pb-2 border-b border-[var(--color-border-light)]">
      {line.runs.length === 0 ? (
        <ClawdMascot pose={line.pose} size={5} accent="var(--color-text-tertiary)" />
      ) : (
        <ul aria-label="Runs today" className="m-0 p-0 list-none flex flex-wrap items-end gap-x-4 gap-y-2">
          {line.runs.map(run => (
            <li key={run.key} className="flex flex-col items-center gap-1">
              <ClawdMascot
                pose={status.schedulerEnabled ? POSE_BY_STATUS[run.status] : 'sleeping'}
                size={3}
                accent={status.schedulerEnabled ? TODAY_STATUS_META[run.status].color : 'var(--color-text-tertiary)'}
              />
              <span className="text-[length:var(--erp-text-dense)] leading-none text-[var(--color-text-secondary)] whitespace-nowrap">
                <strong className="text-[var(--color-text-primary)]">{run.time}</strong> {run.name}
                <span className="sr-only">: {TODAY_STATUS_META[run.status].label}{run.saves ? ', saves the rate' : ''}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="flex-1 min-w-0 flex flex-wrap items-center justify-between gap-x-6 gap-y-1">
        <div className="min-w-0 flex-[1_1_320px]">
          <p role="status" className="m-0 text-[length:var(--erp-text-section)] font-bold text-[var(--color-text-primary)] leading-snug">
            {line.headline}
          </p>
          {line.detail && (
            <p className="m-0 text-[length:var(--erp-text-body)] text-[var(--color-text-secondary)] leading-snug">{line.detail}</p>
          )}
        </div>
        <p className="m-0 flex flex-wrap items-baseline gap-x-5 gap-y-1 text-[length:var(--erp-text-body)] text-[var(--color-text-secondary)]">
          {onSchedulerChange
            ? <SchedulerSwitch enabled={status.schedulerEnabled} onChange={onSchedulerChange} />
            : <span>Scheduler <strong style={{ color: status.schedulerEnabled ? 'var(--color-success-600)' : 'var(--color-danger-600)' }}>{status.schedulerEnabled ? 'On' : 'Off'}</strong></span>}
          <span>Thailand time <strong className="text-[var(--color-text-primary)]">{fmtThaiTime(now)}</strong></span>
          <span>Jobs <strong className="text-[var(--color-text-primary)]">{status.jobs.length}</strong></span>
        </p>
      </div>
    </section>
  );
}
