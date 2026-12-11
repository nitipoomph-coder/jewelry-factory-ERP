// Material Readiness (GET /api/material-forecast) — response types
// Design: docs/modules/material-forecast.md

export type MaterialBucketId =
  | 'shortDueSoon'
  | 'shortWaiting'
  | 'readyDueSoon'
  | 'readyLater'
  | 'noRecipe'
  | 'done';

export type MaterialBaselineReason = 'negative' | 'issuedNoReceipt' | 'noRecord' | 'noPo' | null;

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
  /** A packaging label (PKT): decided by the purchase order of this order, not by stock */
  viaPo: boolean;
  /** Label only: date the goods arrived (the day is not always recorded) */
  arrived: string | null;
  /** Label only: the purchase order document it is waiting on or arrived with */
  poDoc: string | null;
  /** Label the factory makes itself: no purchase order is expected */
  inHouse: boolean;
}

export interface MaterialLine {
  ordNo: string;
  ordLineNo: number;
  itemNo: string;
  custCode: string;
  /** Ship-to of the order (OrdHD) */
  shipTo: string;
  /** The customer's own item code, from the CostDB product master; null when CostDB has none */
  custItem: string | null;
  /** false: taken from another ship-to of the same customer (all of them agree) */
  custItemExact: boolean;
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
  /** Packaging label (PKT): stock is not used; each order is decided by its own PO */
  viaPo: boolean;
  /** Label lines with no PO for this order and code (not verified) */
  noPoLines: number;
  /** Order lines whose label is made in-house (no PO expected) */
  inHouseLines: number;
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

/** Stock of a standard packaging code: noRecord = no movement at all, negative = more issued than received (both not verified) */
export type PackagingStockState = 'ok' | 'low' | 'negative' | 'noRecord';

/** One slot of an item's standard packaging list (CostDB Item_Package). The list holds no quantity per piece. */
export interface PackagingStandardSlot {
  slot: string;
  code: string;
  /** Labels (PKT) are decided per order by their own PO, not by this list */
  isLabel: boolean;
  desc: string;
  type: string;
  unit: string;
  size: string;
  balance: number | null;
  minStock: number | null;
  stockState: PackagingStockState;
}

export interface PackagingStandard {
  itemNo: string;
  shipTo: string;
  found: boolean;
  itemCust: string;
  slots: PackagingStandardSlot[];
}

/** One packaging code with a minimum stock in the packaging master (the list never holds a per-order need) */
export interface PackagingStockRow {
  code: string;
  type: string;
  desc: string;
  unit: string;
  /** Packaging master "Active" flag */
  active: boolean;
  minStock: number;
  /** Received minus issued; null when the code has no stock movement at all */
  balance: number | null;
  state: PackagingStockState;
  /** Pieces issued in the last `recentDays` days */
  recentOut: number;
  lastOut: string | null;
  /** Issued within the last `recentDays` days */
  inUse: boolean;
  /** Purchase lines whose document is not closed (a PK PO line has no received quantity) */
  poLines: number;
  poQty: number;
  poNextDue: string | null;
  /** Open lines whose due date has passed */
  poOverdueLines: number;
  poDocs: string[];
  poDocsMore: boolean;
  /** Open orders whose standard packaging list holds this code (0 = none found; the standard covers only part of the items) */
  orders: number;
  /** Of those orders, how many are past their factory due date */
  overdueOrders: number;
  firstDue: string | null;
}

/** One open order line whose standard packaging list holds a code (reference only, no quantity of packaging) */
export interface PackagingOrderLine {
  ordNo: string;
  lineNo: number;
  itemNo: string;
  custCode: string;
  shipTo: string;
  /** Item pieces not yet finished (not a packaging quantity) */
  qtyLeft: number;
  dueDate: string | null;
  overdue: boolean;
  slot: string;
}

export interface PackagingOrderUse {
  code: string;
  orders: number;
  lines: number;
  /** Lines returned in `rows` (the list is capped, the counts are not) */
  shown: number;
  rows: PackagingOrderLine[];
}

export interface PackagingStockData {
  asOf: string;
  recentDays: number;
  poLookbackDays: number;
  /** Codes that have a minimum in the packaging master */
  rows: PackagingStockRow[];
  /** Active codes issued in the last `recentDays` days that have NO minimum (minStock is 0), lowest balance first */
  noMinRows: PackagingStockRow[];
  counts: Record<PackagingStockState, number>;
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
