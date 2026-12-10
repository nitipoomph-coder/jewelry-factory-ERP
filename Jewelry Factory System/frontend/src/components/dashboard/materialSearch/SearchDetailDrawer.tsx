import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, X } from 'lucide-react';
import { fetchSearchItem, fetchSearchOrder } from '../../../services/materialSearchAPI';
import type { ItemDetail, OrderDetail } from '../../../types/materialSearch';
import { fmtDate, fmtQty } from '../materialReadiness/materialFormat';
import { MaterialItemPhoto } from '../materialReadiness/MaterialItemPhoto';
import { cleanText, fmtMoney, fmtPerPiece, fmtPriceRange } from './searchFormat';

export type DetailRef = { kind: 'item' | 'order'; id: string };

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
                  <td className={TD}>{g.custName || g.custCode}</td>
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
                  <td className={`${TD} font-bold whitespace-nowrap`}>{f.code}</td>
                  <td className={TD}>{cleanText(f.desc)}</td>
                  <td className={`${TD} text-right`}>{fmtPerPiece(f.perPiece)}</td>
                  <td className={`${TD} text-right`}>{fmtQty(f.orders)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      <Section title="Packaging: standard list" note="From the Item Cost program, one code per slot for each ship-to.">
        {data.standard.length === 0 ? <p className="m-0">No standard packaging list for this item.</p> : data.standard.map(s => (
          <div key={s.shipTo} className="flex flex-col gap-0.5">
            <strong className="text-[var(--color-text-primary)]">{s.shipTo || '(no ship-to)'}{s.itemCust && <span className="font-normal text-[var(--color-text-tertiary)]"> · customer item {s.itemCust}</span>}</strong>
            <table className="w-full border-collapse">
              <tbody>
                {s.slots.map(sl => (
                  <tr key={sl.slot}>
                    <td className={`${TD} w-10 text-[var(--color-text-tertiary)]`}>{sl.slot}</td>
                    <td className={`${TD} font-bold whitespace-nowrap`}>{sl.code}</td>
                    <td className={TD}>{cleanText(sl.desc) || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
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
                  <td className={`${TD} font-bold whitespace-nowrap`}>{p.code}</td>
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
                  <td className={TD}>{o.custName || o.custCode} · {o.shipTo || '—'}</td>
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
        <Fact label="Customer">{data.custName || data.custCode || '—'}</Fact>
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
                    <li key={f.code}><strong className="text-[var(--color-text-primary)]">{f.code}</strong> {cleanText(f.desc)} · need {fmtQty(f.need)}, issued {fmtQty(f.issued)}</li>
                  ))}
                </ul>
              )}
              {l.packaging.length > 0 && (
                <ul className="m-0 pl-14 list-none text-[var(--color-text-secondary)]">
                  {l.packaging.map(p => (
                    <li key={p.code}><strong className="text-[var(--color-text-primary)]">{p.code}</strong> {cleanText(p.desc)} · need {fmtQty(p.qty)}</li>
                  ))}
                </ul>
              )}
              {l.findings.length === 0 && l.packaging.length === 0 && <p className="m-0 pl-14 text-[var(--color-text-tertiary)]">No findings or packaging need recorded.</p>}
            </div>
          ))}
        </div>
      </Section>
    </>
  );
}

/** Right-hand drawer for one item or one order; items and orders link to each other */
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
        aria-label={`${top.kind === 'item' ? 'Item' : 'Order'} ${top.id}`}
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
            <span className="text-[length:var(--erp-text-control)] font-bold text-[var(--color-text-tertiary)]">{top.kind === 'item' ? 'Item' : 'Order'}</span>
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
          {top.kind === 'item'
            ? <ItemBody key={top.id} itemNo={top.id} onOpen={onOpen} />
            : <OrderBody key={top.id} ordNo={top.id} onOpen={onOpen} />}
        </div>
      </aside>
    </>,
    document.body,
  );
}
