import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Search } from 'lucide-react';
import PageHeader from '../../layout/PageHeader';
import { BREADCRUMBS } from '../../../config/breadcrumbs';
import { useTopbarRefresh } from '../../../hooks/useTopbarRefresh';
import { searchMaterial } from '../../../services/materialSearchAPI';
import type { SearchResult } from '../../../types/materialSearch';
import { fmtDate, fmtQty } from '../materialReadiness/materialFormat';
import { MaterialItemPhoto } from '../materialReadiness/MaterialItemPhoto';
import { cleanText } from './searchFormat';
import { SearchDetailDrawer, type DetailRef } from './SearchDetailDrawer';

const MIN_CHARS = 3;
const DEBOUNCE_MS = 350;

const FIELD_CLASS =
  'h-9 w-full rounded-md border border-[var(--color-border-default)] bg-[var(--color-ui-surface)] pl-9 pr-3 text-[length:var(--erp-text-body)] text-[var(--color-text-primary)]';

const ROW_BUTTON =
  'w-full flex items-center gap-3 px-1 py-2 bg-transparent border-0 border-b border-[var(--color-border-light)] text-left cursor-pointer hover:bg-[var(--color-ui-raised)]';

/** Search page: one box, results grouped by type, details in a right drawer */
export function MaterialSearch() {
  const [text, setText] = useState('');
  const [term, setTerm] = useState('');
  const [res, setRes] = useState<{ term: string; result: SearchResult | null; error: string | null }>({ term: '', result: null, error: null });
  const [stack, setStack] = useState<DetailRef[]>([]);
  const [reloadTick, setReloadTick] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // Wait for a pause in typing before asking the server
  useEffect(() => {
    const t = window.setTimeout(() => setTerm(text.trim()), DEBOUNCE_MS);
    return () => window.clearTimeout(t);
  }, [text]);

  useEffect(() => {
    if (term.length < MIN_CHARS) return;
    const controller = new AbortController();
    searchMaterial(term, controller.signal)
      .then(r => setRes({ term, result: r, error: null }))
      .catch((e: unknown) => {
        if (!controller.signal.aborted) setRes({ term, result: null, error: e instanceof Error ? e.message : 'Search failed' });
      });
    return () => controller.abort();
  }, [term, reloadTick]);

  // Results of the last answered search stay on screen (dimmed) while the next one loads
  const active = term.length >= MIN_CHARS;
  const loading = active && res.term !== term;
  const result = active ? res.result : null;
  const error = active && res.term === term ? res.error : null;

  // Refresh lives in the Global Topbar: runs the current search again (nothing to refresh before a search)
  useTopbarRefresh(() => {
    setRes(r => ({ ...r, term: '' })); // dims the results until the answer arrives
    setReloadTick(t => t + 1);
  }, loading, !active);

  const open = (ref: DetailRef) => setStack([ref]);
  const empty = result !== null && result.items.length === 0 && result.orders.length === 0 && result.parts.length === 0 && result.pos.length === 0;

  return (
    <div className="erp-page-container flex flex-col h-full bg-[var(--color-ui-canvas)]">
      <div className="no-print">
        <PageHeader
          breadcrumb={BREADCRUMBS.MATERIAL_SEARCH}
          contentLayout="dashboard"
          bottomContent={
            <div className="relative w-[min(520px,100%)]">
              <Search size={15} aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--color-text-tertiary)]" />
              <input
                ref={inputRef}
                type="search"
                value={text}
                onChange={e => setText(e.target.value)}
                placeholder="Item, order, part code or PO number (at least 3 characters)"
                aria-label="Search item, order, part code or PO number"
                className={FIELD_CLASS}
              />
            </div>
          }
        />
      </div>

      <div className="app-content-frame app-content-frame--dashboard app-page-content flex-1 min-h-0 overflow-auto px-2.5 pb-2.5 flex flex-col gap-4 text-[length:var(--erp-text-body)]">
        {error && (
          <div role="alert" className="flex items-center gap-2" style={{ color: 'var(--color-danger-600)' }}>
            <AlertTriangle size={16} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {term.length < MIN_CHARS && !error && (
          <p className="m-0 text-[var(--color-text-secondary)]">
            Type the start of an item (BES3678), an order (BBC26162), a part code (FB-EA004 or PKC01-16) or a PO number (FDP2612 or PPC2612).
            The results show quantity, price, customer and ship-to. Prices stay in each document&apos;s own currency.
          </p>
        )}

        <div className={`flex flex-col gap-4 ${loading && result ? 'opacity-50 pointer-events-none' : ''}`} aria-busy={loading}>
          {loading && !result && <p className="m-0 text-[var(--color-text-secondary)]">Searching…</p>}
          {empty && !loading && <p className="m-0 text-[var(--color-text-secondary)]">Nothing starts with &ldquo;{result.q}&rdquo;.</p>}

          {result && result.items.length > 0 && (
            <section aria-label="Items">
              <h2 className="m-0 mb-1 text-[length:var(--erp-text-section)] font-bold text-[var(--color-text-primary)]">
                Items <span className="font-normal text-[var(--color-text-tertiary)]">{result.items.length}{result.itemsMore ? '+' : ''}</span>
              </h2>
              <ul className="m-0 p-0 list-none">
                {result.items.map(it => (
                  <li key={it.itemNo}>
                    <button type="button" className={ROW_BUTTON} onClick={() => open({ kind: 'item', id: it.itemNo })}>
                      <MaterialItemPhoto itemNo={it.itemNo} size={45} />
                      <span className="font-bold text-[var(--color-text-primary)]">{it.itemNo}</span>
                      <span className="ml-auto text-[var(--color-text-secondary)]">{fmtQty(it.orders)} orders · {fmtQty(it.lines)} lines</span>
                    </button>
                  </li>
                ))}
              </ul>
              {result.itemsMore && <p className="m-0 mt-1 text-[var(--color-text-tertiary)]">More items match. Type more of the number to narrow the list.</p>}
            </section>
          )}

          {result && result.parts.length > 0 && (
            <section aria-label="Parts">
              <h2 className="m-0 mb-1 text-[length:var(--erp-text-section)] font-bold text-[var(--color-text-primary)]">
                Parts <span className="font-normal text-[var(--color-text-tertiary)]">{result.parts.length}{result.partsMore ? '+' : ''}</span>
              </h2>
              <ul className="m-0 p-0 list-none">
                {result.parts.map(p => (
                  <li key={p.code}>
                    <button type="button" className={ROW_BUTTON} onClick={() => open({ kind: 'part', id: p.code })}>
                      {p.kind === 'finding' && <MaterialItemPhoto partCode={p.code} size={45} />}
                      <span className="font-bold text-[var(--color-text-primary)] min-w-[110px]">{p.code}</span>
                      <span className="text-[var(--color-text-secondary)] truncate">{cleanText(p.desc)}</span>
                      <span className="ml-auto whitespace-nowrap text-[var(--color-text-tertiary)]">{p.kind === 'finding' ? 'Findings' : 'Packaging'}</span>
                    </button>
                  </li>
                ))}
              </ul>
              {result.partsMore && <p className="m-0 mt-1 text-[var(--color-text-tertiary)]">More parts match. Type more of the code to narrow the list.</p>}
            </section>
          )}

          {result && result.pos.length > 0 && (
            <section aria-label="Purchase orders">
              <h2 className="m-0 mb-1 text-[length:var(--erp-text-section)] font-bold text-[var(--color-text-primary)]">
                Purchase orders <span className="font-normal text-[var(--color-text-tertiary)]">{result.pos.length}{result.posMore ? '+' : ''}</span>
              </h2>
              <ul className="m-0 p-0 list-none">
                {result.pos.map(p => (
                  <li key={`${p.system}|${p.docuNo}`}>
                    <button type="button" className={ROW_BUTTON} onClick={() => open({ kind: 'po', id: p.docuNo })}>
                      <span className="font-bold text-[var(--color-text-primary)] min-w-[130px]">{p.docuNo}</span>
                      <span className="text-[var(--color-text-secondary)] truncate">{p.system === 'FD' ? 'Findings' : 'Packaging'} · {p.party || '—'}</span>
                      <span className="ml-auto whitespace-nowrap text-[var(--color-text-tertiary)]">{p.status} · {fmtDate(p.date)}</span>
                    </button>
                  </li>
                ))}
              </ul>
              {result.posMore && <p className="m-0 mt-1 text-[var(--color-text-tertiary)]">More purchase orders match. Type more of the number to narrow the list.</p>}
            </section>
          )}

          {result && result.orders.length > 0 && (
            <section aria-label="Orders">
              <h2 className="m-0 mb-1 text-[length:var(--erp-text-section)] font-bold text-[var(--color-text-primary)]">
                Orders <span className="font-normal text-[var(--color-text-tertiary)]">{result.orders.length}{result.ordersMore ? '+' : ''}</span>
              </h2>
              <ul className="m-0 p-0 list-none">
                {result.orders.map(o => (
                  <li key={o.ordNo}>
                    <button type="button" className={ROW_BUTTON} onClick={() => open({ kind: 'order', id: o.ordNo })}>
                      <span className="font-bold text-[var(--color-text-primary)] min-w-[110px]">{o.ordNo}</span>
                      <span className="text-[var(--color-text-secondary)] truncate">{o.custCode} · {o.shipTo || '—'}</span>
                      <span className="ml-auto whitespace-nowrap text-[var(--color-text-tertiary)]">{o.closed ? 'Closed · ' : ''}{fmtDate(o.orderDate)}</span>
                    </button>
                  </li>
                ))}
              </ul>
              {result.ordersMore && <p className="m-0 mt-1 text-[var(--color-text-tertiary)]">More orders match. Type more of the number to narrow the list.</p>}
            </section>
          )}
        </div>
      </div>

      {stack.length > 0 && (
        <SearchDetailDrawer
          stack={stack}
          onOpen={ref => setStack(s => [...s, ref])}
          onBack={() => setStack(s => s.slice(0, -1))}
          onClose={() => setStack([])}
        />
      )}
    </div>
  );
}
