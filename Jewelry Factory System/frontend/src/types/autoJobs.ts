/** Auto Jobs status page: what the scheduler did for each job today and who the server accepted the mail for. */

export type AutoJobStepState = 'pending' | 'active' | 'done' | 'failed' | 'skipped';

export interface AutoJobStep {
  /** 'scheduled' is added for every job; the others are defined by the job itself */
  key: string;
  label: string;
  state: AutoJobStepState;
  /** ISO time the step finished (or failed); null while pending or running */
  at: string | null;
}

export type AutoJobTodayStatus = 'waiting' | 'running' | 'retrying' | 'ok' | 'skipped' | 'gave_up' | 'disabled' | 'missed';

export type RecipientField = 'to' | 'cc' | 'bcc';
/** accepted/rejected = the mail server's answer for that address. Not a read receipt, not mailbox delivery. */
export type RecipientResult = 'accepted' | 'rejected' | 'not_sent';

export interface AutoJobRecipient {
  address: string;
  field: RecipientField;
  result: RecipientResult;
}

export interface AutoJobView {
  id: string;
  label: string;
  /** Daily run time, Thailand time, HH:MM */
  time: string;
  enabled: boolean;
  status: AutoJobTodayStatus;
  steps: AutoJobStep[];
  attempts: number;
  /** ISO time of the next run, or of the next retry when status is retrying */
  nextAt: string | null;
  /** Price sent (USD/oz) once read; null before that */
  price: number | null;
  message: string;
  recipients: AutoJobRecipient[];
}

export type HistoryStatus = 'ok' | 'skipped' | 'retrying' | 'gave_up';

export interface AutoJobHistoryItem {
  at: string;
  jobId: string;
  dateThai: string;
  status: HistoryStatus;
  message: string;
}

export interface AutoJobsStatus {
  schedulerEnabled: boolean;
  /** Problem found in config/autoJobs.json (bad JSON, address outside the company), or null */
  configError: string | null;
  jobs: AutoJobView[];
  history: AutoJobHistoryItem[];
}
