/** One open line of an external send document (see backend/routes/subcontract.js). */
export interface AgingLine {
  docNo: string;
  listNo: number;
  /** YYYY-MM-DD, or null when the document has no date */
  sentDate: string | null;
  dueDate: string | null;
  /** Days since the send date (0 when sent today) */
  ageDays: number;
  /** Days past the due date; 0 when not yet due or no due date */
  overdueDays: number;
  vendorCode: string;
  vendorName: string;
  itemNo: string;
  itemType: string;
  itemMat: string;
  ordNo: string;
  workNo: string;
  /** PCS or PAIRS: never add the two together */
  unit: string;
  /** Header status: N not received, P partly received, O unknown */
  status: string;
  sentQty: number;
  receivedQty: number;
  openQty: number;
}

export interface AgingData {
  asOf: string;
  today: string;
  /** Earliest send date included (YYYY-MM-DD) */
  from: string;
  months: number;
  /** True when the row cap was hit: the oldest lines are kept and the newest are left out */
  truncated: boolean;
  rows: AgingLine[];
}
