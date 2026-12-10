/** Search page (item / order lookup): shapes returned by /api/material-search */

export interface SearchItemHit {
  itemNo: string;
  lines: number;
  orders: number;
}

export interface SearchOrderHit {
  ordNo: string;
  custCode: string;
  custName: string;
  shipTo: string;
  orderDate: string | null;
  closed: boolean;
}

export interface SearchResult {
  q: string;
  items: SearchItemHit[];
  itemsMore: boolean;
  orders: SearchOrderHit[];
  ordersMore: boolean;
}

export interface ItemOrderLine {
  ordNo: string;
  ordLineNo: number;
  itemQty: number;
  finishQty: number;
  price: number | null;
  currency: string;
  custCode: string;
  custName: string;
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
  custName: string;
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

export interface StandardSlot {
  slot: string;
  code: string;
  desc: string;
}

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
}

export interface OrderDetail {
  ordNo: string;
  found: boolean;
  custCode?: string;
  custName?: string;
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
