import { useEffect, useState } from 'react';
import { getCustomerGroupId } from '../../../config/customerGroups';
import { MATERIAL_TONE_COLOR } from '../../../config/materialBuckets';
import { fetchPackagingOrders } from '../../../services/materialForecastAPI';
import type { PackagingOrderUse } from '../../../types/materialForecast';
import { fmtDateShort, fmtQty } from './materialFormat';

interface PackagingOrderUseListProps {
  code: string;
  onOpenOrder: (ordNo: string) => void;
  onOpenItem: (itemNo: string) => void;
}

interface Loaded {
  code: string;
  data: PackagingOrderUse | null;
  error: string | null;
}

const TH = 'px-2 py-1.5 text-left font-bold text-[var(--color-text-secondary)] border-b border-[var(--color-border-default)] whitespace-nowrap';
const TD = 'px-2 py-1.5 border-b border-[var(--color-border-light)] align-top';
const LINK = 'p-0 bg-transparent border-0 cursor-pointer font-semibold text-[var(--color-ui-interactive)] hover:underline';

/**
 * Open order lines whose standard packaging list holds one code. Reference only: the standard has no quantity and covers only
 * part of the items, so this is not the need for the code and changes no status (docs section 22).
 */
export function PackagingOrderUseList({ code, onOpenOrder, onOpenItem }: PackagingOrderUseListProps) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetchPackagingOrders(code, controller.signal)
      .then(data => setLoaded({ code, data, error: null }))
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setLoaded({ code, data: null, error: err instanceof Error ? err.message : 'Could not read the orders' });
      });
    return () => controller.abort();
  }, [code]);

  if (!loaded || loaded.code !== code) return <div className="h-24 opacity-60 bg-[var(--color-ui-raised)]" aria-busy="true" />;
  if (loaded.error || !loaded.data) return <p className="m-0 py-3" style={{ color: 'var(--color-danger-600)' }}>{loaded.error}</p>;

  const { data } = loaded;
  return (
    <div className="flex flex-col gap-2 py-2">
      <p className="m-0 text-[length:var(--erp-text-dense)] text-[var(--color-text-tertiary)]">
        {fmtQty(data.orders)} open {data.orders === 1 ? 'order' : 'orders'} ({fmtQty(data.lines)} {data.lines === 1 ? 'line' : 'lines'}) {data.orders === 1 ? 'has' : 'have'} {code} in the standard packaging list of their item and ship-to, earliest factory due date first.
        {data.shown < data.lines && ` Showing the first ${fmtQty(data.shown)} lines.`} This is not the quantity needed: the standard has no quantity and covers only part of the items.
      </p>
      <div className="overflow-auto max-h-80">
        <table className="w-full border-collapse text-[length:var(--erp-text-dense)]" style={{ minWidth: 640 }}>
          <thead>
            <tr>
              {['Order', 'Customer', 'Item', 'Slot', 'Pieces left', 'Factory due'].map((h, i) => (
                <th key={h} scope="col" className={`${TH} sticky top-0 bg-[var(--color-ui-canvas)] ${i === 4 ? 'text-right' : ''}`}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.rows.map(r => (
              <tr key={`${r.ordNo}|${r.lineNo}|${r.slot}`}>
                <td className={TD}><button type="button" className={LINK} onClick={() => onOpenOrder(r.ordNo)}>{r.ordNo}</button></td>
                <td className={`${TD} whitespace-nowrap`}>{r.custCode}{r.custCode && <span className="text-[var(--color-text-tertiary)]"> · {getCustomerGroupId(r.custCode)}</span>}</td>
                <td className={TD}><button type="button" className={LINK} onClick={() => onOpenItem(r.itemNo)}>{r.itemNo}</button></td>
                <td className={TD}>{r.slot}</td>
                <td className={`${TD} text-right whitespace-nowrap`}>{fmtQty(r.qtyLeft)}</td>
                <td className={`${TD} whitespace-nowrap`}>
                  {r.dueDate ? fmtDateShort(r.dueDate) : '—'}
                  {r.overdue && <span className="font-semibold" style={{ color: MATERIAL_TONE_COLOR.warn }}> · past due</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
