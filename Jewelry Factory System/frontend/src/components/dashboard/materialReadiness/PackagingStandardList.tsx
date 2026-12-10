import { MATERIAL_TONE_COLOR } from '../../../config/materialBuckets';
import type { PackagingStandardSlot } from '../../../types/materialForecast';
import { fmtQty } from './materialFormat';

interface PackagingStandardListProps {
  slots: PackagingStandardSlot[];
  /** Makes the code a link (Search page opens the part drawer) */
  onOpenPart?: (code: string) => void;
  /** Hide labels (PKT): the readiness page decides them per order from their own PO */
  hideLabels?: boolean;
}

const TD = 'px-2 py-1.5 border-b border-[var(--color-border-light)] align-top';
const LINK = 'bg-transparent border-0 p-0 font-bold cursor-pointer text-[var(--color-ui-interactive)] hover:underline';

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

/** Stock cell: the balance, or why there is none. Only "Low" is a colored warning; it is information, not a shortage. */
function StockCell({ slot }: { slot: PackagingStandardSlot }) {
  if (slot.stockState === 'noRecord') {
    return <span className="text-[var(--color-text-tertiary)]" title="PK has no stock movement for this code, so there is no balance to show">No stock record</span>;
  }
  if (slot.stockState === 'negative') {
    return <span style={{ color: MATERIAL_TONE_COLOR.warn }} title="More was issued than received, so the balance is not verified">Not verified</span>;
  }
  const unit = slot.unit ? ` ${slot.unit.toLowerCase()}` : '';
  return (
    <span>
      {fmtQty(slot.balance ?? 0)}{unit}
      {slot.stockState === 'low' && (
        <span className="ml-1.5 font-bold" style={{ color: MATERIAL_TONE_COLOR.warn }} title={`Balance is below the minimum stock of ${fmtQty(slot.minStock ?? 0)} set in the packaging master`}>
          Low · min {fmtQty(slot.minStock ?? 0)}
        </span>
      )}
    </span>
  );
}

/**
 * Standard packaging list of an item for one ship-to (CostDB Item_Package), with the stock of each code.
 * Reference only: the list has no quantity per piece, so nothing here counts a need or a shortage.
 */
export function PackagingStandardList({ slots, onOpenPart, hideLabels = false }: PackagingStandardListProps) {
  const shown = hideLabels ? slots.filter(s => !s.isLabel) : slots;
  if (shown.length === 0) return <p className="m-0 text-[var(--color-text-tertiary)]">No cards, boxes, pouches or wrap in the standard list.</p>;
  return (
    <table className="w-full border-collapse text-[length:var(--erp-text-body)]">
      <tbody>
        {shown.map(s => (
          <tr key={`${s.slot}:${s.code}`}>
            <td className={`${TD} w-10 text-[var(--color-text-tertiary)]`}>{s.slot}</td>
            <td className={`${TD} whitespace-nowrap`}>
              {onOpenPart
                ? <button type="button" className={LINK} onClick={() => onOpenPart(s.code)}>{s.code}</button>
                : <span className="font-semibold text-[var(--color-text-primary)]">{s.code}</span>}
            </td>
            <td className={TD}>
              {oneLine(s.desc) || '—'}
              {s.type && oneLine(s.desc) !== oneLine(s.type) && <div className="text-[length:var(--erp-text-dense)] text-[var(--color-text-tertiary)]">{oneLine(s.type)}</div>}
            </td>
            <td className={`${TD} text-right whitespace-nowrap`}><StockCell slot={s} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
