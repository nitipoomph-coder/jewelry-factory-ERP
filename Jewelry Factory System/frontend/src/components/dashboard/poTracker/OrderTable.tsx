// src/components/dashboard/poTracker/OrderTable.tsx
// Performance rules (see docs/debug-history.md, 2026-11-24): no transitions or animations on rows /
// cells, and column widths come only from <col> elements so a resize drag never re-renders the body.
import { useState, useMemo, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowDown, ArrowUp, ArrowUpDown, Package } from 'lucide-react';
import { type OrderSummary } from '../../../services/orderAPI';
import type { ColumnWidths } from '../../../hooks/useColumnWidths';
import type { SortDir, SortKey } from '../../../hooks/usePOTrackerAdvanced';
import { MASTER_COLS, PINNED_KEYS, getActiveColumnKeys, USER_INPUT_HEAD_BG, USER_INPUT_KEYS, PENDING_QTY_KEYS, PENDING_QTY_HEAD_BG, METRICS_KEYS, METRICS_HEAD_BG, METRICS_BG, COLUMN_GROUPS } from './orderTableConfig';
import './POTracker.css';
import { ViewPickerMenu, type DetailView } from './ViewPickerMenu';

const PINNED_SET = new Set(PINNED_KEYS);


// ─── Column groups ────────────────────────────────────────────────────────────
// Flat table (2026-11-27): no line between every column. A thin vertical line marks only the first
// column of a new group (Customer Data | Production — Stage | Book / QC | Pack / Tag | Issue / Plan),
// like the Order List. The pinned block already ends with its own shadow. N044 copies (`*_n044`)
// belong to the group of their base column.
const GROUP_OF = new Map<string, string>(COLUMN_GROUPS.flatMap(g => g.keys.map(k => [k, g.label] as [string, string])));
const groupOf = (key: string) => GROUP_OF.get(key.replace(/_n044$/, '')) ?? 'base';

// ─── Skeleton ─────────────────────────────────────────────────────────────────
function SkeletonRows({ activeCols, stickyClass }: { activeCols: { key: string; pinned: boolean }[], stickyClass: (key: string) => string }) {
  return (
    <>
      <style>{`
        @keyframes skSh { 0% { background-position: 200% 0 } 100% { background-position: -200% 0 } }
        .skeleton-cell {
          background: linear-gradient(90deg, var(--color-surface-1) 25%, var(--color-surface-2) 50%, var(--color-surface-1) 75%);
          backgroundSize: 400% 100%;
          animation: skSh 1.4s ease-in-out infinite;
        }
      `}</style>
      {Array.from({ length: 12 }).map((_, i) => (
        <tr key={i}>
          {activeCols.map((c) => {
            const isPinned = c.pinned;
            return (
              <td key={c.key} className={isPinned ? stickyClass(c.key) : undefined} style={{
                padding: '8px',
                borderBottom: '1px solid var(--color-border-light)',
                background: isPinned ? 'var(--color-ui-canvas)' : 'transparent',
                position: isPinned ? 'sticky' : undefined,
                zIndex: isPinned ? 15 : undefined,
                boxShadow: isPinned && c.key === 'newReplen' ? 'var(--shadow-pinned)' : 'none',
                boxSizing: 'border-box', overflow: 'hidden',
              }}>
                {c.key === 'photo'
                  ? <div className="skeleton-cell" style={{ width: 38, height: 38, borderRadius: 4, margin: '0 auto' }} />
                  : <div className="skeleton-cell" style={{ height: '14px', borderRadius: '4px' }} />}
              </td>
            );
          })}
        </tr>
      ))}
    </>
  );
}


// ─── Main component ───────────────────────────────────────────────────────────
export default function OrderTable({
  data,
  loading,
  pageOffset = 0,
  visibleKeys,
  columnWidths,
  sort,
}: {
  data: OrderSummary[];
  loading: boolean;
  pageOffset?: number;
  visibleKeys: string[];
  /** From useColumnWidths (owned by the page, which also shows the Reset Columns button). */
  columnWidths: ColumnWidths;
  /** Sortable columns: clicking a header cycles none -> desc -> asc -> none (one column at a time). */
  sort?: { keys: SortKey[]; active: { key: SortKey; dir: SortDir } | null; onToggle: (key: SortKey) => void };
}) {
  const [searchParams] = useSearchParams();
  // Row menu: the clicked row and the mouse position the menu opens at
  const [picker, setPicker] = useState<{ order: OrderSummary; x: number; y: number } | null>(null);
  const { tableRef, colRef, getWidth, tableStyle, stickyClass, handleProps } = columnWidths;

  const activeCols = useMemo(
    () => getActiveColumnKeys(visibleKeys).map((key, index, keys) => {
      const pinned = PINNED_SET.has(key);
      const prev = keys[index - 1];
      const groupStart = !pinned && key !== 'arrow' && prev !== undefined && !PINNED_SET.has(prev) && prev !== 'arrow'
        && groupOf(key) !== groupOf(prev);
      return { key, ...MASTER_COLS[key], pinned, groupStart };
    }),
    [visibleKeys],
  );

  const handleRowClick = (order: OrderSummary, e: React.MouseEvent) => {
    setPicker({ order, x: e.clientX, y: e.clientY });
  };
  const closePicker = useCallback(() => setPicker(null), []);

  // Detail link for the picked row in a given view (same route and query as before)
  const pickedOrder = picker?.order;
  const detailHref = useCallback((view: DetailView) => {
    if (!pickedOrder) return '/po-tracker';
    const query = new URLSearchParams();
    const dateFrom = searchParams.get('dateFrom') || '';
    const dateTo = searchParams.get('dateTo') || '';
    const dateType = searchParams.get('dateType') || '';
    const status = searchParams.get('status') || 'Pending';
    if (dateFrom) query.append('dateFrom', dateFrom);
    if (dateTo) query.append('dateTo', dateTo);
    if (dateType) query.append('dateType', dateType);
    if (status) query.append('status', status);
    query.append('view', view);
    query.append('po', pickedOrder.PONo || '');
    const path = [
      pickedOrder.CustCode || '-',
      encodeURIComponent(pickedOrder.ShipTo || '-'),
      encodeURIComponent(pickedOrder.OrdKind || '-'),
      encodeURIComponent(pickedOrder.OrdMat || '-'),
      encodeURIComponent(pickedOrder.CustDueDate || '-')
    ].join('/');
    return `/po-tracker/group/${path}?${query.toString()}`;
  }, [pickedOrder, searchParams]);

  return (
    <>
      {picker && (
        <ViewPickerMenu
          title={picker.order.PONo || picker.order.OrdNo || 'this order'}
          anchor={picker}
          hrefFor={detailHref}
          onClose={closePicker}
        />
      )}

      <div className="custom-scrollbar" style={{
        overflow: 'auto',
        flex: 1,
        minHeight: 0,
        position: 'relative',
      }}>
        <table ref={tableRef} style={{ borderCollapse: 'separate', borderSpacing: 0, tableLayout: 'fixed', fontFamily: 'var(--font-body)', ...tableStyle }}>
          <colgroup>
            {activeCols.map((c) => (
              <col key={c.key} ref={colRef(c.key)} style={{ width: getWidth(c.key) }} />
            ))}
          </colgroup>
          <thead style={{ position: 'sticky', top: 0, zIndex: 30 }}>
            <tr>
              {activeCols.map((c) => {
                const isPinned = c.pinned;
                const sortKey = sort?.keys.find(k => k === c.key);
                const sortable = sort !== undefined && sortKey !== undefined;
                const dir = sortable && sort.active?.key === sortKey ? sort.active.dir : null;
                return (
                  <th
                    key={c.key}
                    className={isPinned ? stickyClass(c.key) : undefined}
                    aria-sort={sortable ? (dir === 'desc' ? 'descending' : dir === 'asc' ? 'ascending' : 'none') : undefined}
                    style={{
                    background: USER_INPUT_KEYS.has(c.key) ? USER_INPUT_HEAD_BG :
                      PENDING_QTY_KEYS.has(c.key) ? PENDING_QTY_HEAD_BG :
                        METRICS_KEYS.has(c.key) ? METRICS_HEAD_BG : 'var(--color-ui-raised)',
                    padding: '9px 8px', fontSize: 'var(--erp-text-dense)', fontWeight: 900,
                    color: c.key === 'arrow' ? 'var(--color-text-tertiary)' : 'var(--color-text-primary)',
                    textAlign: c.align,
                    borderBottom: '1px solid var(--color-border-strong)',
                    borderLeft: c.groupStart ? '1px solid var(--color-border-light)' : undefined,
                    textTransform: 'capitalize', letterSpacing: 0,
                    position: isPinned ? 'sticky' : 'relative',
                    top: 0,
                    zIndex: isPinned ? 35 : 20,
                    boxSizing: 'border-box',
                    fontFamily: 'var(--font-display)',
                    whiteSpace: 'pre-wrap', wordWrap: 'break-word', lineHeight: '1.2',
                    boxShadow: isPinned && c.key === 'newReplen' ? 'var(--shadow-pinned)' : 'none'
                  }}>
                    {sortable ? (
                      <button
                        type="button"
                        className={`po-sort-btn${dir ? ' is-active' : ''}`}
                        onClick={() => sort.onToggle(sortKey)}
                        title={dir === 'desc' ? 'Largest first. Click: smallest first'
                          : dir === 'asc' ? 'Smallest first. Click: normal order'
                            : 'Normal order. Click: largest first'}
                      >
                        <span>{c.label}</span>
                        {dir === 'desc' ? <ArrowDown size={13} aria-hidden="true" />
                          : dir === 'asc' ? <ArrowUp size={13} aria-hidden="true" />
                            : <ArrowUpDown size={13} aria-hidden="true" className="po-sort-btn__idle" />}
                      </button>
                    ) : (
                      <span>{c.label}</span>
                    )}
                    <div
                      className="resize-handle"
                      style={{
                        position: 'absolute', right: 0, top: 0, bottom: 0, width: '4px',
                        cursor: 'col-resize', zIndex: 40, touchAction: 'none',
                      }}
                      {...handleProps(c.key, c.label.replace(/\s+/g, ' ').trim())}
                    />
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <SkeletonRows activeCols={activeCols} stickyClass={stickyClass} />
            ) : data.length === 0 ? (
              <tr>
                <td colSpan={activeCols.length} style={{ padding: '64px 24px', textAlign: 'center', color: 'var(--color-text-quaternary)', fontSize: 'var(--erp-text-body)', borderBottom: '1px solid var(--color-border-light)' }}>
                  <Package size={28} style={{ margin: '0 auto 14px', opacity: 0.35 }} />
                  <div style={{ fontWeight: 800, letterSpacing: '0.02em' }}>No matching orders found</div>
                  <div style={{ fontSize: '0.75rem', marginTop: '4px', opacity: 0.6 }}>Try adjusting your filters or search keywords</div>
                </td>
              </tr>
            ) : data.map((o, i) => (
              <tr
                key={o.OrdNo + i}
                onClick={(e) => handleRowClick(o, e)}
                className={picker?.order === o ? 'table-row-hover is-picked' : 'table-row-hover'}
                style={{
                  cursor: 'pointer',
                  background: 'transparent',
                }}
              >
                {activeCols.map((c) => {
                  const isPinned = c.pinned;
                  return (
                    <td
                      key={c.key}
                      className={isPinned ? `pinned-col ${stickyClass(c.key)}` : undefined}
                      style={{
                        padding: '8px',
                        textAlign: c.align,
                        fontSize: 'var(--erp-text-control)',
                        fontWeight: 700,
                        color: USER_INPUT_KEYS.has(c.key) ? 'var(--color-warning-700)' : 'var(--color-text-primary)',
                        borderBottom: '1px solid var(--color-border-light)',
                        borderLeft: c.groupStart ? '1px solid var(--color-border-light)' : undefined,
                        background: isPinned ? 'var(--color-ui-canvas)' : (METRICS_KEYS.has(c.key) ? METRICS_BG : 'transparent'),
                        // Only pinned cells are positioned: a stacking context on every cell made the
                        // browser re-layer the whole table on each resize/hover frame.
                        position: isPinned ? 'sticky' : undefined,
                        zIndex: isPinned ? 15 : undefined,
                        boxSizing: 'border-box',
                        whiteSpace: 'nowrap',
                        textOverflow: 'ellipsis',
                        overflow: 'hidden',
                        boxShadow: isPinned && c.key === 'newReplen' ? 'var(--shadow-pinned)' : 'none',
                        ...c.cellStyle?.(o)
                      }}
                    >
                      {c.render(o, i, pageOffset)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <style>{`
        .table-row-hover {
          position: relative;
        }
        .resize-handle:hover,
        .resize-handle[data-active='true'],
        .resize-handle:focus-visible {
          background: var(--color-brand-500) !important;
          outline: none;
        }
        .table-row-hover:hover {
          background: color-mix(in srgb, var(--color-brand-500), transparent 96%) !important;
          box-shadow: inset 4px 0 0 var(--color-brand-500);
        }
        .table-row-hover:hover td:not(.pinned-col) {
          color: var(--color-text-primary) !important;
          background: transparent !important;
        }
        .table-row-hover:hover td.pinned-col {
          color: var(--color-text-primary) !important;
          background: color-mix(in srgb, var(--color-brand-500) 4%, var(--color-ui-canvas)) !important;
        }
        /* Row whose menu is open: stays marked while the mouse moves to the menu */
        .table-row-hover.is-picked {
          box-shadow: inset 4px 0 0 var(--color-brand-500);
        }
        .table-row-hover.is-picked td:not(.pinned-col) {
          background: color-mix(in srgb, var(--color-brand-500) 12%, transparent) !important;
        }
        .table-row-hover.is-picked td.pinned-col {
          background: color-mix(in srgb, var(--color-brand-500) 12%, var(--color-ui-canvas)) !important;
        }


        .custom-scrollbar::-webkit-scrollbar {
          height: 10px;
          width: 10px;
        }
        .custom-scrollbar::-webkit-scrollbar-track {
          background: var(--color-surface-1);
        }
        .custom-scrollbar::-webkit-scrollbar-thumb {
          background: var(--color-border-strong);
          border-radius: 10px;
          border: 2px solid var(--color-surface-1);
        }
        .custom-scrollbar::-webkit-scrollbar-thumb:hover {
          background: var(--color-brand-400);
        }
      `}</style>
    </>
  );
}
