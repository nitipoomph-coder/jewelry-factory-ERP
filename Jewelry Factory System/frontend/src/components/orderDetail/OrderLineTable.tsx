// src/components/orderDetail/OrderLineTable.tsx
// Excel-style grid: rows = order lines, columns = the shared registry filtered by visibleKeys.
// Column widths: hooks/useColumnWidths (drag changes only the <col>, so the body is not re-rendered
// on every pointer move; widths are remembered per user). No transitions on rows / cells.
// 2026-11-30 (flat like the PO Tracker):
// - no line between every column, only where the column group changes; no zebra stripes
// - columns keep the registry order (same as Excel and the Columns list); Order No. is pinned on the left
// - columns whose value is the same on every line are hidden here (hiddenKeys, shown once in the page panel)
// - the photo shows the whole piece (contain) with a larger preview on hover
// - bold only for Order No., Item No., Qty and Balance
import { useMemo } from 'react';
import { Image as ImageIcon } from 'lucide-react';
import { ORDER_DETAIL_COLUMNS, type OrderDetailColumn } from '../../config/orderDetailColumns';
import { formatColumnValue } from './format';
import { psPhotoUrl, attachPhotoFallback } from '../../utils/photoUrl';
import { useColumnWidths } from '../../hooks/useColumnWidths';
import { usePhotoHoverPreview } from '../ui/usePhotoHoverPreview';

// Narrower photo column than the registry's 130 (Excel keeps its own width); a dragged width still wins
const DEFAULT_WIDTHS: Record<string, number> = {
  ...Object.fromEntries(ORDER_DETAIL_COLUMNS.map(c => [c.key, c.width])),
  _photo: 64,
};
const PINNED_KEYS = ['OrdNo'];
const BOLD_KEYS = new Set(['OrdNo', 'ItemNo', 'Qty', 'BalQty']);

// Photo from the network share (PS); if missing the image hides and the icon behind it shows.
function PhotoThumbCell({ line, onPhotoClick }: { line: Record<string, unknown>, onPhotoClick?: (itemNo: string) => void }) {
  const itemNo = line.ItemNo as string | undefined;
  const hover = usePhotoHoverPreview(itemNo);

  return (
    <div
      onClick={(e) => {
        if (itemNo && onPhotoClick) {
          e.stopPropagation();
          hover.close();
          onPhotoClick(itemNo);
        }
      }}
      onMouseEnter={hover.onMouseEnter}
      onMouseLeave={hover.onMouseLeave}
      style={{
        position: 'relative',
        width: 44, height: 32, borderRadius: 3, overflow: 'hidden', margin: '0 auto',
        background: 'var(--color-ui-surface)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
        cursor: itemNo ? 'zoom-in' : 'default',
      }}
    >
      <ImageIcon size={16} style={{ color: 'var(--color-text-quaternary)', position: 'absolute' }} />
      {itemNo && (
        <img
          key={itemNo}
          src={psPhotoUrl(itemNo)}
          alt="item"
          loading="lazy"
          onError={(e) => attachPhotoFallback(e, itemNo)}
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain' }}
        />
      )}
      {hover.preview}
    </div>
  );
}

interface OrderLineTableProps {
  lines: Record<string, unknown>[];
  visibleKeys: string[];
  /** Columns left out of the table because every line has the same value (the page shows them once). */
  hiddenKeys?: string[];
  onRowClick: (line: Record<string, unknown>, index: number) => void;
  onPhotoClick?: (itemNo: string) => void;
}

// Header like the PO Tracker list (theme tokens). userInput = remark columns (typed by users) → amber.
const headerCellStyle = (userInput: boolean, groupStart: boolean, pinned: boolean, lastPinned: boolean): React.CSSProperties => ({
  background: userInput
    ? 'color-mix(in srgb, var(--color-warning-500) 16%, var(--color-ui-raised))'
    : 'var(--color-ui-raised)',
  padding: '8px',
  fontSize: 'var(--erp-text-dense)',
  fontWeight: 900,
  color: 'var(--color-text-primary)',
  borderBottom: '1px solid var(--color-border-strong)',
  borderLeft: groupStart ? '1px solid var(--color-border-light)' : undefined,
  textTransform: 'capitalize',
  letterSpacing: 0,
  fontFamily: 'var(--font-body)',
  position: 'sticky',
  top: 0,
  zIndex: pinned ? 32 : 30,
  boxShadow: lastPinned ? 'var(--shadow-pinned)' : undefined,
  whiteSpace: 'nowrap',
});

export default function OrderLineTable({ lines, visibleKeys, hiddenKeys, onRowClick, onPhotoClick }: OrderLineTableProps) {
  const hiddenSig = (hiddenKeys ?? []).join('|');
  const visibleCols = useMemo(() => {
    const hidden = new Set(hiddenSig ? hiddenSig.split('|') : []);
    // Registry order (Order No. is first, so the pinned column is always on the left)
    const ordered = ORDER_DETAIL_COLUMNS.filter((c) => (c.locked || visibleKeys.includes(c.key)) && !hidden.has(c.key));
    const lastPinnedKey = [...PINNED_KEYS].reverse().find(k => ordered.some(c => c.key === k));
    return ordered.map((c, i) => ({
      ...c,
      pinned: PINNED_KEYS.includes(c.key),
      lastPinned: c.key === lastPinnedKey,
      // A thin vertical line only where the group changes, and never right after the pinned shadow
      groupStart: i > 0 && !PINNED_KEYS.includes(c.key) && !PINNED_KEYS.includes(ordered[i - 1].key) && ordered[i - 1].group !== c.group,
    }));
  }, [visibleKeys, hiddenSig]);

  const { tableRef, colRef, getWidth, tableStyle, stickyClass, handleProps } = useColumnWidths(
    'order-detail-lines', DEFAULT_WIDTHS, { minWidth: 40, keys: visibleCols.map(c => c.key), stickyKeys: PINNED_KEYS },
  );

  const renderCell = (col: OrderDetailColumn, line: Record<string, unknown>, rowIdx: number) => {
    if (col.key === '_rowNo') return rowIdx + 1;
    if (col.key === '_photo') return <PhotoThumbCell line={line} onPhotoClick={onPhotoClick} />;
    const raw = line[col.key];
    const isNegative = col.negativeIsAlert && Number(raw) < 0;
    return (
      <span style={isNegative ? { color: 'var(--color-danger-500)', fontWeight: 800 } : undefined}>
        {formatColumnValue(col, raw)}
      </span>
    );
  };

  return (
    <div className="custom-scrollbar order-line-table-scroll" style={{ flex: 1, minHeight: 0, overflow: 'auto', position: 'relative' }}>
      <table ref={tableRef} style={{ borderCollapse: 'separate', borderSpacing: 0, tableLayout: 'fixed', fontFamily: 'var(--font-body)', ...tableStyle }}>
        <colgroup>
          {visibleCols.map((col) => (
            <col key={col.key} ref={colRef(col.key)} style={{ width: getWidth(col.key) }} />
          ))}
        </colgroup>
        <thead>
          <tr>
            {visibleCols.map((col) => (
              <th
                key={col.key}
                className={col.pinned ? stickyClass(col.key) : undefined}
                style={{ ...headerCellStyle(col.group === 'remark', col.groupStart, col.pinned, col.lastPinned), overflow: 'hidden', textOverflow: 'ellipsis', textAlign: col.align }}
              >
                {col.label}
                <div
                  className="col-resizer"
                  style={{
                    position: 'absolute',
                    right: 0,
                    top: 0,
                    bottom: 0,
                    width: '5px',
                    cursor: 'col-resize',
                    zIndex: 10,
                    opacity: 0.5,
                    touchAction: 'none',
                  }}
                  {...handleProps(col.key, col.label)}
                />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {lines.map((line, i) => {
            const isClosed = line.CloseStatus === 'Y';
            const rowBg = isClosed ? 'var(--color-surface-2)' : 'var(--color-ui-canvas)';
            return (
              <tr
                key={i}
                className="order-line-row"
                onClick={() => onRowClick(line, i)}
                style={{ cursor: 'pointer', filter: isClosed ? 'grayscale(80%)' : 'none', opacity: isClosed ? 0.65 : 1 }}
              >
                {visibleCols.map((col) => {
                  const bg = col.group === 'remark'
                    ? `color-mix(in srgb, var(--color-warning-500) 9%, ${rowBg})`
                    : (col.key === 'BalQty' ? 'color-mix(in srgb, var(--color-brand-500), transparent 95%)' : rowBg);

                  return (
                    <td
                      key={col.key}
                      className={col.pinned ? `order-line-pinned ${stickyClass(col.key)}` : undefined}
                      style={{
                        background: bg,
                        padding: '4px 8px', fontSize: 'var(--erp-text-control)', fontWeight: BOLD_KEYS.has(col.key) ? 800 : 500,
                        color: 'var(--color-text-primary)',
                        textAlign: col.align,
                        borderBottom: '1px solid var(--color-border-light)',
                        borderLeft: col.groupStart ? '1px solid var(--color-border-light)' : undefined,
                        // Only pinned cells are positioned (a stacking context on every cell slows resize / hover)
                        position: col.pinned ? 'sticky' : undefined,
                        zIndex: col.pinned ? 15 : undefined,
                        boxShadow: col.lastPinned ? 'var(--shadow-pinned)' : undefined,
                        whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                      }}
                    >
                      {renderCell(col, line, i)}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>

      <style>{`
        .order-line-row:hover td {
          background: color-mix(in srgb, var(--color-brand-500) 10%, var(--color-ui-canvas)) !important;
        }
        .col-resizer:hover,
        .col-resizer[data-active='true'],
        .col-resizer:focus-visible {
          background: var(--color-brand-500) !important;
          opacity: 1 !important;
          outline: none;
        }
      `}</style>
    </div>
  );
}
