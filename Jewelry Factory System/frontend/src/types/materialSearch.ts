/** Search page (item / order lookup): shapes returned by /api/material-search */
import type { PackagingStandardSlot } from './materialForecast';

export interface SearchItemHit {
  itemNo: string;
  lines: number;
  orders: number;
}

export interface SearchOrderHit {
  ordNo: string;
  custCode: string;
  shipTo: string;
  orderDate: string | null;
  closed: boolean;
}

export interface SearchPartHit {
  code: string;
  kind: 'finding' | 'packaging';
  desc: string;
}

export interface SearchPoHit {
  docuNo: string;
  /** FD = findings purchase order, PK = packaging purchase order */
  system: 'FD' | 'PK';
  party: string;
  date: string | null;
  status: string;
}

export interface SearchResult {
  q: string;
  items: SearchItemHit[];
  itemsMore: boolean;
  orders: SearchOrderHit[];
  ordersMore: boolean;
  parts: SearchPartHit[];
  partsMore: boolean;
  pos: SearchPoHit[];
  posMore: boolean;
}

export interface ItemOrderLine {
  ordNo: string;
  ordLineNo: number;
  itemQty: number;
  finishQty: number;
  price: number | null;
  currency: string;
  custCode: string;
  shipTo: string;
  orderDate: string | null;
  factoryDue: string | null;
  custDue: string | null;
  closed: boolean;
}

/** Money of one currency inside one ship-to: never added across currencies */
export interface ItemShipToMoney {
  currency: string;
  amount: number;
  minPrice: number | null;
  maxPrice: number | null;
  /** Pieces on lines that have no price */
  unpricedQty: number;
}

export interface ItemShipToSummary {
  custCode: string;
  shipTo: string;
  orders: number;
  qty: number;
  money: ItemShipToMoney[];
}

export interface ItemFinding {
  code: string;
  desc: string;
  orders: number;
  perPiece: number | null;
}

export interface ItemPkPerOrder {
  code: string;
  desc: string;
  orders: number;
}

export type StandardSlot = PackagingStandardSlot;

export interface StandardShipTo {
  shipTo: string;
  itemCust: string;
  slots: StandardSlot[];
}

export interface ItemDetail {
  itemNo: string;
  itemDesc: string;
  found: boolean;
  /** More order lines exist than were read */
  truncated: boolean;
  orders: ItemOrderLine[];
  byShipTo: ItemShipToSummary[];
  findings: ItemFinding[];
  pkPerOrder: ItemPkPerOrder[];
  standard: StandardShipTo[];
}

export interface OrderLineFinding {
  code: string;
  desc: string;
  need: number;
  issued: number;
  issueStatus: string;
}

export interface OrderLinePackaging {
  code: string;
  desc: string;
  qty: number;
}

export interface OrderLineDetail {
  ordLineNo: number;
  itemNo: string;
  itemDesc: string;
  itemQty: number;
  finishQty: number;
  price: number | null;
  findings: OrderLineFinding[];
  packaging: OrderLinePackaging[];
  /** Standard packaging list of the item for this order's ship-to; empty = none on file */
  standard: PackagingStandardSlot[];
}

export interface OrderDetail {
  ordNo: string;
  found: boolean;
  custCode?: string;
  shipTo?: string;
  currency?: string;
  proFac?: string;
  orderDate?: string | null;
  factoryDue?: string | null;
  custDue?: string | null;
  closed?: boolean;
  totalQty?: number;
  total?: number;
  unpricedLines?: number;
  lines?: OrderLineDetail[];
}

/** Open need of one part on one order line */
export interface PartNeed {
  ordNo: string;
  ordLineNo: number;
  itemNo: string;
  custCode: string;
  factoryDue: string | null;
  custDue: string | null;
  need: number;
  issued: number;
  open: number;
}

/** One purchase order line that holds the part */
export interface PartPoLine {
  docuNo: string;
  listNo: number;
  orderDate: string | null;
  vendor: string;
  qty: number;
  received: number;
  unit: string;
  price: number | null;
  priceUnit: string;
  /** Empty when the document has no currency (every PK purchase order) */
  currency: string;
  amount: number | null;
  dueDate: string | null;
  eta: string | null;
  open: boolean;
  /** PK only: date the goods arrived, from the tracking table */
  arrived?: string | null;
  status?: string;
}

export interface PartStock {
  balance: number;
  inQty: number;
  outQty: number;
  movements: number;
  note: string | null;
}

export interface PartDetail {
  code: string;
  kind: 'finding' | 'packaging';
  found: boolean;
  desc: string;
  unit: string;
  stock: PartStock;
  needs: PartNeed[];
  needsTruncated: boolean;
  pos: PartPoLine[];
  /** Findings: items whose orders need this part, with quantity per piece */
  items?: { itemNo: string; orders: number; perPiece: number | null }[];
  itemsMore?: boolean;
  /** Packaging: items whose standard list holds this code, and items with a PK need per order */
  masterName?: string;
  masterType?: string;
  standardItems?: { itemNo: string; shipTos: number }[];
  standardItemsMore?: boolean;
  orderItems?: { itemNo: string; orders: number }[];
  orderItemsMore?: boolean;
}

export interface PoLine {
  listNo: number;
  code: string;
  desc: string;
  qty: number;
  received: number;
  unit: string;
  price: number | null;
  priceUnit: string;
  priceType: string;
  currency: string;
  amount: number | null;
  ordNo: string;
  dueDate: string | null;
  eta: string | null;
  open: boolean;
  arrived: string | null;
}

export interface PoDetail {
  system: 'FD' | 'PK' | null;
  docuNo: string;
  found: boolean;
  orderDate?: string | null;
  dueDate?: string | null;
  supplierShipDate?: string | null;
  party?: string;
  shipTo?: string;
  poRef?: string;
  status?: string;
  confirmed?: boolean;
  remark?: string;
  lines?: PoLine[];
  /** Amount per currency; the empty currency means "not recorded" and is never added to a real one */
  totals?: { currency: string; amount: number }[];
  unpricedLines?: number;
}
