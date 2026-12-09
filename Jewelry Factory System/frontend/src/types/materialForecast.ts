// Material Readiness (GET /api/material-forecast) — response types
// Design: docs/modules/material-forecast.md

export type MaterialBucketId =
  | 'shortDueSoon'
  | 'shortWaiting'
  | 'readyDueSoon'
  | 'readyLater'
  | 'noRecipe'
  | 'done';

export type MaterialBaselineReason = 'negative' | 'issuedNoReceipt' | 'noRecord' | null;

export interface MaterialLinePart {
  kind: 'finding' | 'packaging';
  code: string;
  desc: string;
  unit: string;
  need: number;
  allocated: number;
  shortage: number;
  incomingQty: number;
  incomingCovered: boolean;
  eta: string | null;
  /** Open quantity on POs for this part whose date has passed; they cover nothing. Set only when the part is short. */
  overduePoQty: number;
  /** Earliest date among those overdue POs */
  overduePoEta: string | null;
  unverified: boolean;
  baselineReason: MaterialBaselineReason;
}

export interface MaterialLine {
  ordNo: string;
  ordLineNo: number;
  itemNo: string;
  custCode: string;
  proFac: string;
  itemQty: number;
  finishQty: number;
  /** The due date used for urgency: factory or customer due, by the chosen basis */
  due: string | null;
  factoryDue: string | null;
  custDue: string | null;
  fidDueDate: string | null;
  daysLeft: number | null;
  overdue: boolean;
  bucket: MaterialBucketId;
  started: boolean;
  finished: boolean;
  hasRecipe: boolean;
  hasPackaging: boolean;
  readyDate: string | null;
  shortParts: number;
  unverifiedParts: number;
  parts: MaterialLinePart[];
}

export interface MaterialPart {
  kind: 'finding' | 'packaging';
  code: string;
  desc: string;
  unit: string;
  balance: number;
  noBaseline: boolean;
  baselineReason: MaterialBaselineReason;
  inLedger: boolean;
  openNeed: number;
  allocated: number;
  shortage: number;
  incomingOpen: number;
  incomingUsed: number;
  incomingOverdue: number;
  overdueEta: string | null;
  nextEta: string | null;
  lineCount: number;
}

export type MaterialFilterBasis = 'factory' | 'customer';
export type MaterialFilterFactory = 'ALL' | 'FBE' | 'CLL';
export type MaterialFilterMaterial = 'both' | 'findings' | 'packaging';

export interface MaterialForecastParams {
  dateFrom: string;
  dateTo: string;
  dateBasis: MaterialFilterBasis;
  factory: MaterialFilterFactory;
  material: MaterialFilterMaterial;
  nearDueDays: number;
}

export interface MaterialForecastData {
  asOf: string;
  today: string;
  params: MaterialForecastParams;
  notes: { packagingApproximate: boolean; packagingIncomingIgnored: boolean };
  summary: {
    lines: number;
    buckets: Record<MaterialBucketId, number>;
    noBaselinePartsInUse: number;
    noBaselinePartsAll: number;
    partsShort: number;
  };
  lines: MaterialLine[];
  parts: MaterialPart[];
}
