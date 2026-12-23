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

/** idle = today is not a run day of the job (it works on some days of the week only, see backend/jobs/runDays.js) */
export type AutoJobTodayStatus = 'waiting' | 'running' | 'retrying' | 'ok' | 'skipped' | 'gave_up' | 'disabled' | 'missed' | 'idle';

export type RecipientField = 'to' | 'cc' | 'bcc';
/** accepted/rejected = the mail server's answer for that address. Not a read receipt, not mailbox delivery. */
export type RecipientResult = 'accepted' | 'rejected' | 'not_sent';

export interface AutoJobRecipient {
  address: string;
  field: RecipientField;
  result: RecipientResult;
}

/** What an Approve Date round sent: the numbers of the mail's summary block and the first day it looked at ('since', Thai date 'YYYY-MM-DD'). Rounds saved before the ledger was added have `from` and `to` (a time window) instead. */
export interface ApproveSummary {
  orders: number;
  qty: number;
  usd: number;
  eur: number;
  /** How many EUR orders were counted; the EUR amount shows only when this is above 0 (older saved rounds have no value) */
  eurOrders?: number;
  /** Total Silver Weight in grams (silver items only); rounds saved before this was added have none */
  silverG?: number;
  /** Orders counted in `orders` but left out of qty and amounts (prefixes in `excludedPrefixes`) */
  leftOutOfTotals: number;
  excludedPrefixes: string[];
  /** Orders whose pieces alone are left out of qty (prefixes in `qtyExcludedPrefixes`); rounds saved before this was added have none */
  leftOutOfQty?: number;
  qtyExcludedPrefixes?: string[];
  /** First day of orders looked at; orders already in the ledger are not counted */
  since?: string;
  /** Orders found but left out because an earlier mail already carried them */
  alreadyMailed?: number;
  /** Orders left out because Sales Assistant or ADMINISTRATOR approved them in one click */
  skippedApprovers?: number;
  /** Old rounds only (time window, 'YYYY-MM-DD HH:MM:SS') */
  from?: string;
  to?: string;
  round: string;
}

/** The four figures of a Sales Target mail, USD */
export interface SalesTargetFigures {
  target: number;
  achieved: number;
  /** Target minus Achieved, never below zero */
  remaining: number;
  /** Achieved / Target, whole percent (above 100 when the month is above target) */
  percent: number;
}

/** What a Sales Target run sent: its figures, the month ('YYYY-MM') and the first and last day counted ('YYYY-MM-DD') */
export interface SalesTargetSummary extends SalesTargetFigures {
  month: string;
  from: string;
  to: string;
}

/** One run of a job today. A job with one daily time has one round; Approve Date has two. */
export interface AutoJobRoundView {
  /** Run time, Thailand time, HH:MM */
  time: string;
  status: AutoJobTodayStatus;
  steps: AutoJobStep[];
  attempts: number;
  nextAt: string | null;
  price: number | null;
  /** Orders and totals the round sent (Approve Date); null before that and for other jobs */
  summary: ApproveSummary | null;
  /** Figures the round sent (Sales Target); null before that and for other jobs */
  sales?: SalesTargetSummary | null;
  message: string;
  recipients: AutoJobRecipient[];
}

export interface AutoJobView {
  id: string;
  label: string;
  /** First daily run time, Thailand time, HH:MM */
  time: string;
  /** Every run time of the day, ascending */
  times: string[];
  /** One entry per run of the day; the fields below (status, steps ...) are those of the round that matters now */
  rounds: AutoJobRoundView[];
  enabled: boolean;
  /** Each run also saves a value to the database (silver rate save is on in the config) */
  savesToDb: boolean;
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
  /** Run time of the round (HH:MM) for jobs that run several times a day; null otherwise */
  round: string | null;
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

/** Manual run buttons (silver rate job): what the button does */
export type AutoJobRunAction = 'mail' | 'save' | 'both';

/** Current Kitco bar and today's database rows, side by side so the price can be checked by eye */
/** The mail as it would be sent now (Preview button). `html` is a whole page with the chart images embedded. */
export interface MailPreview {
  subject: string;
  html: string;
  nowThai: string;
  chartCount: number;
  /** Approve Date only: number of orders in the preview window */
  orderCount?: number;
}

/** Approve Date: the orders a mail sent now would hold (approved by Sales since `since`, not mailed yet), read only */
export interface ApprovePeek {
  dateThai: string;
  nowThai: string;
  /** First day looked at, 'YYYY-MM-DD' */
  since: string;
  roundLabel: string;
  summary: Pick<ApproveSummary, 'orders' | 'qty' | 'usd' | 'eur' | 'eurOrders' | 'silverG' | 'leftOutOfTotals' | 'excludedPrefixes' | 'leftOutOfQty' | 'qtyExcludedPrefixes'> | null;
  /** Orders found but already carried by an earlier mail (not listed) */
  alreadyMailed: number;
  /** Orders left out because Sales Assistant or ADMINISTRATOR approved them in one click */
  skippedApprovers: number;
  orders: { orderNo: string; customer: string; qty: number; currency: string; amountOrder: number; amountUsd: number; silverG: number }[];
  error: string | null;
}

/** Sales Target: the figures a manual mail would carry today (month so far), read only. `error` says why there are none (no target in the config, or the database could not be read). */
export interface SalesTargetPeek {
  dateThai: string;
  nowThai: string;
  /** 'YYYY-MM' */
  month: string;
  /** First and last day counted ('YYYY-MM-DD') */
  from: string;
  to: string;
  sales: SalesTargetFigures | null;
  error: string | null;
}

export interface SilverPeek {
  /** Thai date (YYYY-MM-DD) and the Thai time (HH:MM) the Kitco price was read for; nowThai is null when Kitco failed */
  dateThai: string;
  nowThai: string | null;
  kitco: {
    /** Latest Kitco price (what a manual run uses); open/high/low/close below are the current hour bar */
    price: number;
    barStampUtc: string;
    open: number;
    high: number;
    low: number;
    close: number;
    /** The hour is not finished yet, so the numbers can still move */
    partial: boolean;
    previousDateThai: string | null;
    previousOpen: number | null;
    change: number | null;
    changePercent: number | null;
  } | null;
  kitcoError: string | null;
  rows: { time: string; londonFix: number; silverRate: string; matSilverPrc: number; currUsd: number; user: string }[];
  rowsError: string | null;
}

/** Old Pending Orders: one sales name (exact OrdHD.SalesName) that has old pending orders now. group null = no group in the config owns the name, so no mail carries its orders. */
export interface OldPendingSalesRow {
  name: string;
  orders: number;
  group: string | null;
  /** The name of this sales name's Excel file in the mail; null when no group owns the name */
  excel: string | null;
}

/** Old Pending Orders: one mail a send now would make (one per group that has orders), with its Excel files (one per sales name) */
export interface OldPendingMail {
  group: string;
  orders: number;
  subject: string;
  attachmentNames: string[];
  to: string[];
  cc: string[];
  bcc: string[];
  /** Why the group's recipients are wrong (a send refuses to start until it is fixed); null when they are fine */
  error: string | null;
}

/**
 * Old Pending Orders: what a mail sent now would hold, read only (one SELECT, no Excel file is built). Customers never appear.
 * `error` says why there is nothing to show (no block in the config, a config mistake, or the database could not be read).
 */
export interface OldPendingPeek {
  dateThai: string;
  nowThai: string;
  /** Order dates looked at, 'YYYY-MM-DD'; from is null when there is no upper age limit */
  from: string | null;
  to: string | null;
  minMonths: number | null;
  prefixes: string[];
  /** Old pending orders found in total */
  orders: number;
  /** One row per sales name that has orders now (a name without orders is left out); the rows of one group come together, then the names without a group */
  sales: OldPendingSalesRow[];
  mails: OldPendingMail[];
  /** Every group whose recipients are wrong, also a group without orders: a real send checks every group first and refuses to start */
  groupErrors: { group: string; error: string }[];
  error: string | null;
}
