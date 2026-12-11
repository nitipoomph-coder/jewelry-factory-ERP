import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, X } from 'lucide-react';
import { fetchSearchItem, fetchSearchOrder, fetchSearchPart, fetchSearchPo } from '../../../services/materialSearchAPI';
import type { ItemDetail, OrderDetail, PartDetail, PoDetail } from '../../../types/materialSearch';
import { fmtDate, fmtQty } from '../materialReadiness/materialFormat';
import { MaterialItemPhoto } from '../materialReadiness/MaterialItemPhoto';
import { PackagingStandardList } from '../materialReadiness/PackagingStandardList';
import { cleanText, fmtMoney, fmtPerPiece, fmtPriceRange } from './searchFormat';

export type DetailRef = { kind: 'item' | 'order' | 'part' | 'po'; id: string };

const KIND_LABEL: Record<DetailRef['kind'], string> = { item: 'Item', order: 'Order', part: 'Part', po: 'Purchase order' };

interface SearchDetailDrawerProps {
  /** Drawers opened one from another: the last one is shown, Back returns to the one before */
  stack: DetailRef[];
  onOpen: (ref: DetailRef) => void;
  onBack: () => void;
  onClose: () => void;
}

const TH = 'px-2 py-1.5 text-left font-bold text-[var(--color-text-secondary)] border-b border-[var(--color-border-default)] whitespace-nowrap';
const TD = 'px-2 py-1.5 border-b border-[var(--color-border-light)] align-top';
const LINK = 'bg-transparent border-0 p-0 font-bold cursor-pointer text-[var(--color-ui-interactive)] hover:underline';
const ROWS_SHOWN = 50;

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="m-0 text-[length:var(--erp-text-body)] font-bold text-[var(--color-text-primary)]">{title}</h3>
      {note && <p className="m-0 text-[length:var(--erp-text-dense)] text-[var(--color-text-tertiary)]">{note}</p>}
      {children}
    </section>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-[length:var(--erp-text-control)] font-bold">{label}</dt>
      <dd className="m-0 text-[var(--color-text-primary)]">{children}</dd>
    </div>
  );
}

/** Loads one detail record; the previous record is dropped as soon as the reference changes */
function useDetail<T>(load: (signal: AbortSignal) => Promise<T>, key: string) {
  const [state, setState] = useState<{ key: string; data: T | null; error: string | null }>({ key: '', data: null, error: null });
  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal)
      .then(data => setState({ key, data, error: null }))
      .catch((e: unknown) => {
        if (!controller.signal.aborted) setState({ key, data: null, error: e instanceof Error ? e.message : 'Request failed' });
      });
    return () => controller.abort();
    // `load` is rebuilt on every render; the key says when the record really changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const current = state.key === key;
  return { data: current ? state.data : null, error: current ? state.error : null, loading: !current };
}

function ItemBody({ itemNo, onOpen }: { itemNo: string; onOpen: (ref: DetailRef) => void }) {
  const { data, error, loading } = useDetail<ItemDetail>(signal => fetchSearchItem(itemNo, signal), `item:${itemNo}`);
  const [shown, setShown] = useState(ROWS_SHOWN);
  if (loading) return <p className="m-0">Loading…</p>;
  if (error || !data) return <p role="alert" className="m-0" style={{ color: 'var(--color-danger-600)' }}>{error ?? 'No data'}</p>;
  if (!data.found) return <p className="m-0">No order line carries item {itemNo}.</p>;

  const pieces = data.orders.reduce((s, o) => s + o.itemQty, 0);
  const orderCount = new Set(data.orders.map(o => o.ordNo)).size;

  return (
    <>
      <p className="m-0">
        {fmtQty(data.orders.length)} order lines on {fmtQty(orderCount)} orders · {fmtQty(pieces)} pieces
        {data.truncated && ' · only the newest lines are read'}
      </p>

      <Section title="Customer and ship-to" note="Amounts are quantity times unit price, kept apart by currency. Lines with no price are counted in pieces only.">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse">
            <thead>
              <tr><th className={TH}>Customer</th><th className={TH}>Ship-to</th><th className={`${TH} text-right`}>Orders</th><th className={`${TH} text-right`}>Pieces</th><th className={`${TH} text-right`}>Unit price</th><th className={`${TH} text-right`}>Amount</th></tr>
            </thead>
            <tbody>
              {data.byShipTo.map(g => (
                <tr key={`${g.custCode}|${g.shipTo}`}>
                  <td className={TD}>{g.custCode}</td>
                  <td className={TD}>{g.shipTo || '—'}</td>
                  <td className={`${TD} text-right`}>{fmtQty(g.orders)}</td>
                  <td className={`${TD} text-right`}>{fmtQty(g.qty)}</td>
                  <td className={`${TD} text-right whitespace-nowrap`}>
                    {g.money.map(m => <div key={m.currency}>{fmtPriceRange(m.minPrice, m.maxPrice)} {m.minPrice != null ? m.currency : ''}</div>)}
                  </td>
                  <td className={`${TD} text-right whitespace-nowrap`}>
                    {g.money.map(m => (
                      <div key={m.currency}>
                        {m.minPrice != null ? fmtMoney(m.amount, m.currency) : '—'}
                        {m.unpricedQty > 0 && <span className="text-[var(--color-text-tertiary)]"> · {fmtQty(m.unpricedQty)} pcs no price</span>}
                      </div>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="Findings used" note="From the findings need of this item's orders; quantity per piece = need divided by pieces ordered.">
        {data.findings.length === 0 ? <p className="m-0">No findings need is recorded for this item.</p> : (
          <table className="w-full border-collapse">
            <thead><tr><th className={TH}>Code</th><th className={TH}>Description</th><th className={`${TH} text-right`}>Per piece</th><th className={`${TH} text-right`}>Orders</th></tr></thead>
            <tbody>
              {data.findings.map(f => (
                <tr key={f.code}>
                  <td className={`${TD} whitespace-nowrap`}><button type="button" className={LINK} onClick={() => onOpen({ kind: 'part', id: f.code })}>{f.code}</button></td>
                  <td className={TD}>{cleanText(f.desc)}</td>
                  <td className={`${TD} text-right`}>{fmtPerPiece(f.perPiece)}</td>
                  <td className={`${TD} text-right`}>{fmtQty(f.orders)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      <Section title="Packaging: standard list" note="From the Item Cost program, per ship-to. A list has no quantity per piece, so it shows what an item uses and the stock of each code, not what an order needs.">
        {data.standard.length === 0 ? <p className="m-0">No standard packaging list for this item.</p> : data.standard.map(s => (
          <div key={s.shipTo} className="flex flex-col gap-0.5">
            <strong className="text-[var(--color-text-primary)]">{s.shipTo || '(no ship-to)'}{s.itemCust && <span className="font-normal text-[var(--color-text-tertiary)]"> · customer item {s.itemCust}</span>}</strong>
            <PackagingStandardList slots={s.slots} onOpenPart={code => onOpen({ kind: 'part', id: code })} />
          </div>
        ))}
      </Section>

      <Section title="Packaging: in PK per order" note="PK holds a need per order for labels only. Cards, boxes and pouches appear only in the standard list above.">
        {data.pkPerOrder.length === 0 ? <p className="m-0">No order of this item has packaging need in PK.</p> : (
          <table className="w-full border-collapse">
            <thead><tr><th className={TH}>Code</th><th className={TH}>Description</th><th className={`${TH} text-right`}>Orders</th></tr></thead>
            <tbody>
              {data.pkPerOrder.map(p => (
                <tr key={p.code}>
                  <td className={`${TD} whitespace-nowrap`}><button type="button" className={LINK} onClick={() => onOpen({ kind: 'part', id: p.code })}>{p.code}</button></td>
                  <td className={TD}>{cleanText(p.desc)}</td>
                  <td className={`${TD} text-right`}>{fmtQty(p.orders)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      <Section title="Order lines">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse">
            <thead>
              <tr><th className={TH}>Order</th><th className={TH}>Customer · ship-to</th><th className={`${TH} text-right`}>Qty</th><th className={`${TH} text-right`}>Done</th><th className={`${TH} text-right`}>Unit price</th><th className={TH}>Factory due</th><th className={TH}>Customer due</th></tr>
            </thead>
            <tbody>
              {data.orders.slice(0, shown).map(o => (
                <tr key={`${o.ordNo}|${o.ordLineNo}`}>
                  <td className={`${TD} whitespace-nowrap`}>
                    <button type="button" className={LINK} onClick={() => onOpen({ kind: 'order', id: o.ordNo })}>{o.ordNo}</button>
                    <span className="text-[var(--color-text-tertiary)]"> /{o.ordLineNo}{o.closed ? ' · closed' : ''}</span>
                  </td>
                  <td className={TD}>{o.custCode} · {o.shipTo || '—'}</td>
                  <td className={`${TD} text-right`}>{fmtQty(o.itemQty)}</td>
                  <td className={`${TD} text-right`}>{fmtQty(o.finishQty)}</td>
                  <td className={`${TD} text-right whitespace-nowrap`}>{o.price != null && o.price > 0 ? fmtMoney(o.price, o.currency) : '—'}</td>
                  <td className={`${TD} whitespace-nowrap`}>{fmtDate(o.factoryDue)}</td>
                  <td className={`${TD} whitespace-nowrap`}>{fmtDate(o.custDue)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {shown < data.orders.length && (
          <button type="button" className={`${LINK} self-start`} onClick={() => setShown(n => n + ROWS_SHOWN)}>
            Show more ({fmtQty(data.orders.length - shown)} left)
          </button>
        )}
      </Section>
    </>
  );
}

function OrderBody({ ordNo, onOpen }: { ordNo: string; onOpen: (ref: DetailRef) => void }) {
  const { data, error, loading } = useDetail<OrderDetail>(signal => fetchSearchOrder(ordNo, signal), `order:${ordNo}`);
  if (loading) return <p className="m-0">Loading…</p>;
  if (error || !data) return <p role="alert" className="m-0" style={{ color: 'var(--color-danger-600)' }}>{error ?? 'No data'}</p>;
  if (!data.found) return <p className="m-0">Order {ordNo} was not found.</p>;
  const cur = data.currency ?? '';
  return (
    <>
      <dl className="m-0 grid gap-x-6 gap-y-2" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
        <Fact label="Customer">{data.custCode || '—'}</Fact>
        <Fact label="Ship-to">{data.shipTo || '—'}</Fact>
        <Fact label="Order date">{fmtDate(data.orderDate)}</Fact>
        <Fact label="Factory due">{fmtDate(data.factoryDue)}</Fact>
        <Fact label="Customer due">{fmtDate(data.custDue)}</Fact>
        <Fact label="Factory">{data.proFac || '—'}</Fact>
        <Fact label="Pieces">{fmtQty(data.totalQty ?? 0)}</Fact>
        <Fact label="Order value">
          {fmtMoney(data.total ?? 0, cur)}
          {(data.unpricedLines ?? 0) > 0 && <div className="text-[var(--color-text-tertiary)]">{data.unpricedLines} lines have no price</div>}
        </Fact>
      </dl>

      <Section title="Lines" note="Findings and packaging are the need recorded for each line. PK keeps a need per order for labels only.">
        <div className="flex flex-col">
          {(data.lines ?? []).map(l => (
            <div key={l.ordLineNo} className="flex flex-col gap-1 py-2 border-b border-[var(--color-border-light)]">
              <div className="flex items-start gap-3">
                <MaterialItemPhoto itemNo={l.itemNo} size={45} />
                <div className="flex-1 min-w-0">
                  <button type="button" className={LINK} onClick={() => onOpen({ kind: 'item', id: l.itemNo })}>{l.itemNo}</button>
                  <span className="text-[var(--color-text-tertiary)]"> /{l.ordLineNo}</span>
                  {l.itemDesc && <div className="text-[var(--color-text-secondary)] break-words">{cleanText(l.itemDesc)}</div>}
                </div>
                <div className="text-right whitespace-nowrap">
                  <div>{fmtQty(l.itemQty)} pcs{l.finishQty > 0 && <span className="text-[var(--color-text-tertiary)]"> · {fmtQty(l.finishQty)} done</span>}</div>
                  <div className="text-[var(--color-text-secondary)]">{l.price != null && l.price > 0 ? `${fmtMoney(l.price, cur)} each` : 'no price'}</div>
                </div>
              </div>
              {l.findings.length > 0 && (
                <ul className="m-0 pl-14 list-none text-[var(--color-text-secondary)]">
                  {l.findings.map(f => (
                    <li key={f.code}><button type="button" className={LINK} onClick={() => onOpen({ kind: 'part', id: f.code })}>{f.code}</button> {cleanText(f.desc)} · need {fmtQty(f.need)}, issued {fmtQty(f.issued)}</li>
                  ))}
                </ul>
              )}
              {l.packaging.length > 0 && (
                <ul className="m-0 pl-14 list-none text-[var(--color-text-secondary)]">
                  {l.packaging.map(p => (
                    <li key={p.code}><button type="button" className={LINK} onClick={() => onOpen({ kind: 'part', id: p.code })}>{p.code}</button> {cleanText(p.desc)} · need {fmtQty(p.qty)}</li>
                  ))}
                </ul>
              )}
              {l.findings.length === 0 && l.packaging.length === 0 && <p className="m-0 pl-14 text-[var(--color-text-tertiary)]">No findings or packaging need recorded.</p>}
              <details className="pl-14">
                <summary className="cursor-pointer font-bold text-[var(--color-text-secondary)]">
                  Standard packaging{l.standard.length > 0 ? ` (${l.standard.length})` : ''}
                </summary>
                {l.standard.length === 0
                  ? <p className="m-0 mt-1 text-[var(--color-text-tertiary)]">No standard on file for this item and ship-to.</p>
                  : <PackagingStandardList slots={l.standard} onOpenPart={code => onOpen({ kind: 'part', id: code })} />}
              </details>
            </div>
          ))}
        </div>
      </Section>
    </>
  );
}


function PartBody({ code, onOpen }: { code: string; onOpen: (ref: DetailRef) => void }) {
  const { data, error, loading } = useDetail<PartDetail>(signal => fetchSearchPart(code, signal), `part:${code}`);
  const [needsShown, setNeedsShown] = useState(ROWS_SHOWN);
  if (loading) return <p className="m-0">Loading…</p>;
  if (error || !data) return <p role="alert" className="m-0" style={{ color: 'var(--color-danger-600)' }}>{error ?? 'No data'}</p>;
  if (!data.found) return <p className="m-0">Nothing is recorded for part {code}.</p>;

  const unit = data.unit ? <span className="text-[var(--color-text-tertiary)]"> {data.unit.toLowerCase()}</span> : null;
  const openNeed = data.needs.reduce((s, n) => s + n.open, 0);
  const lastPrice = data.pos.find(p => p.price != null && p.price > 0);
  const openPos = data.pos.filter(p => p.open);
  const openQty = openPos.reduce((s, p) => s + Math.max(0, p.qty - p.received), 0);
  const isPk = data.kind === 'packaging';

  return (
    <>
      <p className="m-0 text-[var(--color-text-primary)] break-words">
        {cleanText(data.desc) || '—'}
        {data.masterType && <span className="text-[var(--color-text-tertiary)]"> · {cleanText(data.masterType)}</span>}
      </p>

      <dl className="m-0 grid gap-x-6 gap-y-2" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
        <Fact label="On hand">{fmtQty(data.stock.balance)}{unit}</Fact>
        <Fact label="Received / issued (all time)">{fmtQty(data.stock.inQty)} / {fmtQty(data.stock.outQty)}</Fact>
        <Fact label="Open need (open orders)">{fmtQty(openNeed)}{unit}</Fact>
        <Fact label="On order (open POs)">{openQty > 0 ? <>{fmtQty(openQty)}{unit}</> : isPk && openPos.length > 0 ? `${openPos.length} PO lines` : '—'}</Fact>
        <Fact label="Latest price">
          {lastPrice
            ? <>{fmtMoney(lastPrice.price, lastPrice.currency).replace(/ $/, '')}{lastPrice.priceUnit && ` / ${lastPrice.priceUnit}`}{!lastPrice.currency && <span className="text-[var(--color-text-tertiary)]"> · no currency recorded</span>}<div className="text-[var(--color-text-tertiary)]">{lastPrice.docuNo}, {fmtDate(lastPrice.orderDate)}</div></>
            : '—'}
        </Fact>
      </dl>
      {data.stock.note && <p className="m-0 font-semibold" style={{ color: 'var(--color-warning-600)' }}>{data.stock.note}</p>}
      {isPk && <p className="m-0 text-[length:var(--erp-text-dense)] text-[var(--color-text-tertiary)]">PK keeps a need per order for labels only. Other packaging has no per-order need, and no received-to-date figure on a PO, so a PO counts as open until its document is closed or the goods are marked arrived.</p>}

      <Section title="Open need by order" note="Orders that are not closed, with lines not finished. Earliest factory due first.">
        {data.needs.length === 0 ? <p className="m-0">No open order needs this part.</p> : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse">
                <thead><tr><th className={TH}>Order</th><th className={TH}>Item</th><th className={TH}>Customer</th><th className={TH}>Factory due</th><th className={`${TH} text-right`}>Need</th>{!isPk && <th className={`${TH} text-right`}>Issued</th>}</tr></thead>
                <tbody>
                  {data.needs.slice(0, needsShown).map(n => (
                    <tr key={`${n.ordNo}|${n.ordLineNo}|${n.itemNo}`}>
                      <td className={`${TD} whitespace-nowrap`}><button type="button" className={LINK} onClick={() => onOpen({ kind: 'order', id: n.ordNo })}>{n.ordNo}</button></td>
                      <td className={TD}><button type="button" className={LINK} onClick={() => onOpen({ kind: 'item', id: n.itemNo })}>{n.itemNo}</button></td>
                      <td className={TD}>{n.custCode}</td>
                      <td className={`${TD} whitespace-nowrap`}>{fmtDate(n.factoryDue)}</td>
                      <td className={`${TD} text-right`}>{fmtQty(n.need)}</td>
                      {!isPk && <td className={`${TD} text-right`}>{fmtQty(n.issued)}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {needsShown < data.needs.length && (
              <button type="button" className={`${LINK} self-start`} onClick={() => setNeedsShown(n => n + ROWS_SHOWN)}>Show more ({fmtQty(data.needs.length - needsShown)} left)</button>
            )}
            {data.needsTruncated && <p className="m-0 text-[var(--color-text-tertiary)]">More orders need this part than are listed.</p>}
          </>
        )}
      </Section>

      <Section title="Purchase orders" note={isPk ? 'Prices are as written on the PO. PK purchase orders record no currency; they are shown as THB.' : 'Newest first. Price and currency are those of each line; nothing is converted.'}>
        {data.pos.length === 0 ? <p className="m-0">No purchase order holds this part.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse">
              <thead><tr><th className={TH}>PO</th><th className={TH}>Date</th><th className={TH}>Supplier</th><th className={`${TH} text-right`}>Qty</th>{!isPk && <th className={`${TH} text-right`}>Received</th>}<th className={TH}>Due / arrival</th><th className={`${TH} text-right`}>Unit price</th><th className={TH}>State</th></tr></thead>
              <tbody>
                {data.pos.map(p => (
                  <tr key={`${p.docuNo}|${p.listNo}`}>
                    <td className={`${TD} whitespace-nowrap`}><button type="button" className={LINK} onClick={() => onOpen({ kind: 'po', id: p.docuNo })}>{p.docuNo}</button></td>
                    <td className={`${TD} whitespace-nowrap`}>{fmtDate(p.orderDate)}</td>
                    <td className={TD}>{p.vendor || '—'}</td>
                    <td className={`${TD} text-right`}>{fmtQty(p.qty)}{p.unit && <span className="text-[var(--color-text-tertiary)]"> {p.unit.toLowerCase()}</span>}</td>
                    {!isPk && <td className={`${TD} text-right`}>{fmtQty(p.received)}</td>}
                    <td className={`${TD} whitespace-nowrap`}>{p.arrived ? `arrived ${fmtDate(p.arrived)}` : fmtDate(p.eta || p.dueDate)}</td>
                    <td className={`${TD} text-right whitespace-nowrap`}>
                      {p.price != null && p.price > 0 ? <>{p.price.toLocaleString('en-US', { maximumFractionDigits: 4 })} {p.currency}{p.priceUnit && <span className="text-[var(--color-text-tertiary)]"> / {p.priceUnit}</span>}</> : '—'}
                    </td>
                    <td className={`${TD} whitespace-nowrap`} style={{ color: p.open ? 'var(--color-warning-600)' : undefined }}>{p.open ? 'Open' : 'Done'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      {!isPk && (
        <Section title="Items that use this part" note="Quantity per piece = need divided by pieces ordered.">
          {(data.items ?? []).length === 0 ? <p className="m-0">No order carries this part.</p> : (
            <table className="w-full border-collapse">
              <thead><tr><th className={TH}>Item</th><th className={`${TH} text-right`}>Per piece</th><th className={`${TH} text-right`}>Orders</th></tr></thead>
              <tbody>
                {(data.items ?? []).map(i => (
                  <tr key={i.itemNo}>
                    <td className={TD}><button type="button" className={LINK} onClick={() => onOpen({ kind: 'item', id: i.itemNo })}>{i.itemNo}</button></td>
                    <td className={`${TD} text-right`}>{fmtPerPiece(i.perPiece)}</td>
                    <td className={`${TD} text-right`}>{fmtQty(i.orders)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {data.itemsMore && <p className="m-0 text-[var(--color-text-tertiary)]">More items use this part; the {ROWS_SHOWN} with the most orders are listed.</p>}
        </Section>
      )}

      {isPk && (
        <>
          <Section title="Items with this code in their standard list" note="From the Item Cost program; the number is the ship-tos that use it.">
            {(data.standardItems ?? []).length === 0 ? <p className="m-0">No item's standard list holds this code.</p> : (
              <p className="m-0 flex flex-wrap gap-x-4 gap-y-1">
                {(data.standardItems ?? []).map(i => (
                  <span key={i.itemNo}><button type="button" className={LINK} onClick={() => onOpen({ kind: 'item', id: i.itemNo })}>{i.itemNo}</button> <span className="text-[var(--color-text-tertiary)]">{i.shipTos} ship-to</span></span>
                ))}
                {data.standardItemsMore && <span className="text-[var(--color-text-tertiary)]">and more</span>}
              </p>
            )}
          </Section>
          <Section title="Items with a PK need per order" note="Labels only: other packaging has no per-order need.">
            {(data.orderItems ?? []).length === 0 ? <p className="m-0">No order has a PK need for this code.</p> : (
              <p className="m-0 flex flex-wrap gap-x-4 gap-y-1">
                {(data.orderItems ?? []).map(i => (
                  <span key={i.itemNo}><button type="button" className={LINK} onClick={() => onOpen({ kind: 'item', id: i.itemNo })}>{i.itemNo}</button> <span className="text-[var(--color-text-tertiary)]">{i.orders} orders</span></span>
                ))}
                {data.orderItemsMore && <span className="text-[var(--color-text-tertiary)]">and more</span>}
              </p>
            )}
          </Section>
        </>
      )}
    </>
  );
}

function PoBody({ docuNo, onOpen }: { docuNo: string; onOpen: (ref: DetailRef) => void }) {
  const { data, error, loading } = useDetail<PoDetail>(signal => fetchSearchPo(docuNo, signal), `po:${docuNo}`);
  if (loading) return <p className="m-0">Loading…</p>;
  if (error || !data) return <p role="alert" className="m-0" style={{ color: 'var(--color-danger-600)' }}>{error ?? 'No data'}</p>;
  if (!data.found) return <p className="m-0">Purchase order {docuNo} was not found.</p>;
  const isPk = data.system === 'PK';
  const lines = data.lines ?? [];

  return (
    <>
      <dl className="m-0 grid gap-x-6 gap-y-2" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
        <Fact label="Type">{isPk ? 'Packaging (PK)' : 'Findings (FD)'}</Fact>
        <Fact label="Status">{data.status || '—'}</Fact>
        <Fact label={isPk ? 'Supplier' : 'Vendor'}>{data.party || '—'}</Fact>
        <Fact label="PO date">{fmtDate(data.orderDate)}</Fact>
        <Fact label={isPk ? 'Delivery date' : 'Due date'}>{fmtDate(data.dueDate)}</Fact>
        {isPk && <Fact label="Supplier ship date">{fmtDate(data.supplierShipDate)}</Fact>}
        {isPk && <Fact label="Ship-to">{data.shipTo || '—'}</Fact>}
        {isPk && data.poRef && <Fact label="Reference">{data.poRef}</Fact>}
        <Fact label="Total">
          {(data.totals ?? []).length === 0 ? '—' : (data.totals ?? []).map(t => (
            <div key={t.currency}>{fmtMoney(t.amount, t.currency).replace(/ $/, '')}{!t.currency && <span className="text-[var(--color-text-tertiary)]"> · no currency recorded</span>}</div>
          ))}
          {(data.unpricedLines ?? 0) > 0 && <div className="text-[var(--color-text-tertiary)]">{data.unpricedLines} lines have no price</div>}
        </Fact>
      </dl>
      {data.remark && <p className="m-0 break-words">Remark: {cleanText(data.remark)}</p>}
      <p className="m-0 text-[length:var(--erp-text-dense)] text-[var(--color-text-tertiary)]">
        {isPk
          ? 'PK purchase orders record no currency; amounts are shown as THB. Received quantity is not kept on a PK purchase order.'
          : 'Currency is read from each line: the header currency of FD purchase orders does not match the lines. Totals are kept apart by currency.'}
      </p>

      <Section title="Lines">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse">
            <thead>
              <tr><th className={TH}>#</th><th className={TH}>Part</th><th className={`${TH} text-right`}>Qty</th>{!isPk && <th className={`${TH} text-right`}>Received</th>}<th className={`${TH} text-right`}>Unit price</th><th className={`${TH} text-right`}>Amount</th><th className={TH}>Order</th><th className={TH}>Due / arrival</th><th className={TH}>State</th></tr>
            </thead>
            <tbody>
              {lines.map(l => (
                <tr key={l.listNo}>
                  <td className={TD}>{l.listNo}</td>
                  <td className={TD}>
                    <button type="button" className={LINK} onClick={() => onOpen({ kind: 'part', id: l.code })}>{l.code}</button>
                    <div className="text-[var(--color-text-secondary)] break-words max-w-[260px]">{cleanText(l.desc)}</div>
                  </td>
                  <td className={`${TD} text-right`}>{fmtQty(l.qty)}{l.unit && <span className="text-[var(--color-text-tertiary)]"> {l.unit.toLowerCase()}</span>}</td>
                  {!isPk && <td className={`${TD} text-right`}>{fmtQty(l.received)}</td>}
                  <td className={`${TD} text-right whitespace-nowrap`}>
                    {l.price != null && l.price > 0 ? <>{l.price.toLocaleString('en-US', { maximumFractionDigits: 4 })} {l.currency}{l.priceUnit && <span className="text-[var(--color-text-tertiary)]"> / {l.priceUnit}</span>}</> : '—'}
                  </td>
                  <td className={`${TD} text-right whitespace-nowrap`}>{l.amount != null && l.amount > 0 ? `${l.amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${l.currency}`.trim() : '—'}</td>
                  <td className={TD}>
                    {l.ordNo ? l.ordNo.split(', ').map(o => (
                      <div key={o}><button type="button" className={LINK} onClick={() => onOpen({ kind: 'order', id: o })}>{o}</button></div>
                    )) : '—'}
                  </td>
                  <td className={`${TD} whitespace-nowrap`}>{l.arrived ? `arrived ${fmtDate(l.arrived)}` : fmtDate(l.eta || l.dueDate)}</td>
                  <td className={`${TD} whitespace-nowrap`} style={{ color: l.open ? 'var(--color-warning-600)' : undefined }}>{l.open ? 'Open' : 'Done'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
    </>
  );
}

/** Right-hand drawer for one item, order, part or purchase order; they link to each other */
export function SearchDetailDrawer({ stack, onOpen, onBack, onClose }: SearchDetailDrawerProps) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const top = stack[stack.length - 1];

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return createPortal(
    <>
      <div className="fixed inset-0 z-[996] bg-[var(--color-overlay-scrim)]" onClick={onClose} aria-hidden="true" />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={`${KIND_LABEL[top.kind]} ${top.id}`}
        className="fixed top-0 right-0 bottom-0 z-[997] flex flex-col w-[min(760px,100vw)] bg-[var(--color-ui-surface)] border-l border-[var(--color-border-default)] shadow-[var(--shadow-panel)]"
      >
        <header className="flex items-center gap-3 px-4 pt-4 pb-3 border-b border-[var(--color-border-light)]">
          {stack.length > 1 && (
            <button
              type="button"
              onClick={onBack}
              aria-label="Back"
              className="w-8 h-8 inline-flex items-center justify-center rounded-md bg-transparent border-0 cursor-pointer text-[var(--color-text-secondary)] hover:bg-[var(--color-ui-raised)]"
            >
              <ArrowLeft size={18} />
            </button>
          )}
          {top.kind === 'item' && <MaterialItemPhoto itemNo={top.id} size={60} />}
          <div className="flex-1 min-w-0 flex flex-col">
            <span className="text-[length:var(--erp-text-control)] font-bold text-[var(--color-text-tertiary)]">{KIND_LABEL[top.kind]}</span>
            <h2 className="m-0 text-[length:var(--erp-text-section)] font-bold text-[var(--color-text-primary)] break-words">{top.id}</h2>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-8 h-8 inline-flex items-center justify-center rounded-md bg-transparent border-0 cursor-pointer text-[var(--color-text-secondary)] hover:bg-[var(--color-ui-raised)]"
          >
            <X size={18} />
          </button>
        </header>

        <div className="flex-1 overflow-auto px-4 py-3 flex flex-col gap-4 text-[length:var(--erp-text-body)] text-[var(--color-text-secondary)]">
          {top.kind === 'item' && <ItemBody key={top.id} itemNo={top.id} onOpen={onOpen} />}
          {top.kind === 'order' && <OrderBody key={top.id} ordNo={top.id} onOpen={onOpen} />}
          {top.kind === 'part' && <PartBody key={top.id} code={top.id} onOpen={onOpen} />}
          {top.kind === 'po' && <PoBody key={top.id} docuNo={top.id} onOpen={onOpen} />}
        </div>
      </aside>
    </>,
    document.body,
  );
}
