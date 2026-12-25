import type { AutoJobView } from '../../../types/autoJobs';
import { ClawdMascot } from './ClawdMascot';
import { EMPTY_RUN, moodOf, stateWords, waitSeconds, type JobRun } from './testMailState';
import './testMail.css';

interface TestMailJobListProps {
  jobs: AutoJobView[];
  /** The scheduler of this backend; off = no job sends by itself, whatever its own switch says */
  schedulerEnabled: boolean;
  runs: Record<string, JobRun>;
  askingId: string | null;
  selectedId: string;
  now: number;
  /** The status is being read again: the list dims */
  busy: boolean;
  onSelect: (jobId: string) => void;
}

/** Left side of the Test Mail page: every mail with its schedule, its last test of this visit and the seconds until the next one. A new job shows up here by itself. */
export function TestMailJobList({ jobs, schedulerEnabled, runs, askingId, selectedId, now, busy, onSelect }: TestMailJobListProps) {
  return (
    <nav aria-label="Mails" aria-busy={busy} className={`testmail-jobs content-scrollbar ${busy ? 'opacity-50 pointer-events-none' : ''}`}>
      <ul className="testmail-jobs__list m-0 p-0 list-none">
        {jobs.map(job => {
          const run = runs[job.id] ?? EMPTY_RUN;
          const asking = askingId === job.id;
          const selected = job.id === selectedId;
          const scheduled = job.enabled && schedulerEnabled;
          const state = stateWords(run, asking);
          const wait = run.phase === 'sending' ? 0 : waitSeconds(run, now);
          const mood = moodOf(run, asking, now);
          // A mail that is not sent by itself sleeps until somebody works with it
          const pose = mood.pose === 'waiting' && !scheduled ? 'sleeping' : mood.pose;
          return (
            <li key={job.id} className="min-w-0">
              <button
                type="button"
                aria-current={selected ? 'true' : undefined}
                onClick={() => onSelect(job.id)}
                className={`flex w-full items-center gap-3 px-2 py-2.5 text-left border-0 border-b border-solid border-[var(--color-border-light)] cursor-pointer text-[var(--color-text-primary)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--color-ui-interactive)] ${selected ? 'bg-[var(--color-ui-raised)]' : 'bg-transparent hover:bg-[var(--color-table-row-alt)]'}`}
              >
                <ClawdMascot pose={pose} size={2} accent={mood.color} />
                <span className="min-w-0 flex-1 flex flex-col gap-0.5 leading-tight">
                  <span title={job.label} className={`truncate text-[length:var(--erp-text-body)] ${selected ? 'font-bold' : 'font-semibold'}`}>{job.label}</span>
                  <span className="truncate text-[length:var(--erp-text-dense)] text-[var(--color-text-tertiary)]">
                    {scheduled ? 'Schedule on' : 'Schedule off'} · <strong style={{ color: state.color }}>{state.text}</strong>
                  </span>
                </span>
                {/* Always there, so a countdown never moves the text */}
                <span className="w-9 shrink-0 text-right text-[length:var(--erp-text-control)] font-bold tabular-nums text-[var(--color-warning-600)]">
                  {wait > 0 && <span title="Until the next test of this mail">{wait} s</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
