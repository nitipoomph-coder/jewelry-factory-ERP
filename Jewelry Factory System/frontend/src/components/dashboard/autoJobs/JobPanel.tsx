import { useState, type ComponentType, type ReactNode } from 'react';
import { AlertTriangle, BanIcon, CalendarCheck, CalendarOff, CircleCheck, CircleMinus, CircleX, Clock, Hand as HandIcon, History, LoaderCircle, Mail, RotateCw } from 'lucide-react';
import { ErpButton } from '../../ui/ErpButtons';
import type { AutoJobRunResult } from '../../../services/autoJobsAPI';
import type { AutoJobHistoryItem, AutoJobRunAction, AutoJobTodayStatus, AutoJobView, MailPreview } from '../../../types/autoJobs';
import { ClawdMascot } from './ClawdMascot';
import type { ClawdPose } from './clawdPoses';
import { JobHistory, LastRun } from './JobHistory';
import { JobMailTab } from './JobMailTab';
import { hasRoundToday, jobStory, type JobDay } from './jobStory';
import { JobTabs, type JobTab } from './JobTabs';
import { RoundSheet } from './RoundSheet';
import type { HandMood, HandTabProps } from './useHandRun';
import './jobPanel.css';

type TabId = 'today' | 'hand' | 'mail' | 'history';

interface JobPanelProps {
  job: AutoJobView;
  day: JobDay;
  /** Another mail is open. This one stays on the page, so a run that works here goes on and its answer is not lost. */
  hidden: boolean;
  /** The status is being read again: the answer and the sheet dim */
  busy: boolean;
  history: AutoJobHistoryItem[];
  jobLabels: Record<string, string>;
  testMailPath: string | null;
  /** The Run by Hand tab of this mail. Left out for a mail that has none and in the sample preview, which has no backend. */
  Hand?: ComponentType<HandTabProps>;
  onRun: (action: AutoJobRunAction) => Promise<AutoJobRunResult>;
  onPreview?: () => Promise<MailPreview>;
  /** The switch of this mail, if it has one */
  options?: ReactNode;
}

const STATE_ICON: Record<AutoJobTodayStatus, typeof Clock> = {
  ok: CircleCheck, waiting: Clock, running: LoaderCircle, retrying: RotateCw, gave_up: CircleX, missed: AlertTriangle, skipped: CircleMinus, idle: CalendarOff, disabled: BanIcon,
};

const MOOD_POSE: Record<Exclude<HandMood, null>, ClawdPose> = { working: 'working', ok: 'happy', fail: 'failed' };

/**
 * The right side of the page, the same shell for every mail. First the answer (what state, what next), then one topic per tab:
 * Today (the steps of every round, or the last run on a day without one), Run by Hand, Mail (how it is made and who gets it) and History.
 */
export function JobPanel({ job, day, hidden, busy, history, jobLabels, testMailPath, Hand, onRun, onPreview, options }: JobPanelProps) {
  const [active, setActive] = useState<TabId>('today');
  const [opened, setOpened] = useState<TabId[]>(['today']);
  const [mood, setMood] = useState<HandMood>(null);
  const open = (id: TabId) => {
    setActive(id);
    setOpened(prev => (prev.includes(id) ? prev : [...prev, id]));
  };

  const story = jobStory(job, day);
  const Icon = story.partly ? AlertTriangle : STATE_ICON[story.status];
  const pointToHand = story.trouble && !!Hand;

  const tabs: JobTab<TabId>[] = [
    { id: 'today', label: 'Today', icon: <CalendarCheck size={15} aria-hidden="true" />, panel: hasRoundToday(job, day.now) ? <RoundSheet job={job} schedulerEnabled={day.schedulerEnabled} /> : <LastRun jobId={job.id} rows={history} /> },
    ...(Hand ? [{ id: 'hand' as const, label: 'Run by Hand', icon: <HandIcon size={15} aria-hidden="true" />, alert: pointToHand, panel: <Hand job={job} day={day} shown={!hidden && active === 'hand'} onRun={onRun} onMood={setMood} /> }] : []),
    { id: 'mail', label: 'Mail', icon: <Mail size={15} aria-hidden="true" />, panel: <JobMailTab job={job} onPreview={onPreview} testMailPath={testMailPath} options={options} /> },
    { id: 'history', label: 'History', icon: <History size={15} aria-hidden="true" />, panel: <JobHistory jobId={job.id} rows={history} jobLabels={jobLabels} now={day.now} /> },
  ];

  return (
    <section aria-label={job.label} aria-busy={busy} hidden={hidden} className="job-panel">
      <header className="job-head">
        <ClawdMascot pose={mood ? MOOD_POSE[mood] : story.pose} size={5} accent={story.color} className="job-head__clawd" />
        <div className="min-w-0">
          <h2 className="job-head__name">
            {job.label}
            <span role="status" className="job-head__state" style={{ color: story.color }}>
              <Icon size={17} strokeWidth={2.25} aria-hidden="true" className={story.status === 'running' ? 'motion-safe:animate-spin' : ''} />
              {story.word}
            </span>
          </h2>
          <p className="job-head__text">{story.text}</p>
        </div>
        {pointToHand && active !== 'hand' && <ErpButton variant="primary" icon={<HandIcon size={14} aria-hidden="true" />} onClick={() => open('hand')}>Run by Hand</ErpButton>}
      </header>
      <JobTabs label={`${job.label}, parts`} tabs={tabs} active={active} opened={opened} onOpen={open} />
    </section>
  );
}
