// src/pages/OrderDetailPage.tsx
import { useState, useEffect, useRef, useCallback, type ReactNode } from 'react';
import { useParams, useSearchParams, useNavigate, useLocation } from 'react-router-dom';
import { AlertTriangle, ChevronDown, ChevronLeft, Search, Package, DollarSign, RefreshCw, Layers, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import PageHeader from '../components/layout/PageHeader';
import { BREADCRUMBS } from '../config/breadcrumbs';
import { fetchOrderDetail, fetchOrderByPo, fetchOrderByGroup, type OrderDetail } from '../services/poTrackerAPI';
import OrderLineTable from '../components/orderDetail/OrderLineTable';
import LineDetailDrawer from '../components/orderDetail/LineDetailDrawer';
import OrderDetailCustomViewModal from '../components/orderDetail/OrderDetailCustomViewModal';
import { ORDER_DETAIL_COLUMNS, ORDER_DETAIL_COLUMNS_BY_KEY, COLUMN_GROUP_PRESETS, type ColumnPreset } from '../config/orderDetailColumns';
import { fQty, fAmt, formatColumnValue } from '../components/orderDetail/format';
import { useTopbarActions } from '../contexts/TopbarActionContext';
import { ErpButton, ErpSegmentedControl } from '../components/ui/ErpButtons';
import { currentUserKey } from '../hooks/useColumnWidths';
import './OrderDetail.css';

const PRESET_BUTTONS: { key: ColumnPreset; label: string; icon: ReactNode }[] = [
  { key: 'Sales', label: 'Sales View', icon: <DollarSign size={14} /> },
  { key: 'Production', label: 'Production View', icon: <Package size={14} /> },
  { key: 'All', label: 'All Details', icon: <Layers size={14} /> },
];

const VIEW_PARAM_TO_PRESET: Record<string, ColumnPreset> = { sales: 'Sales', prod: 'Production', all: 'All' };

// Left panel open / collapsed, saved per user (option 3 layout, 2026-11-30)
const PANEL_KEY = 'order-detail-panel:v1';
function loadPanelOpen(): boolean {
  try {
    return localStorage.getItem(`${PANEL_KEY}:${currentUserKey()}`) !== 'closed';
  } catch {
    return true;
  }
}

// Header-like columns: when every shown line has the same value, the table hides the column and the
// panel shows the value once ("Same for all lines"). They come back in the table when values differ.
const SHARED_CANDIDATE_KEYS = ['CustCode', 'Sales', 'PONo', 'PONo2', 'Destination', 'OrdDate', 'DueDate', 'QCDate', 'CustDueDate'];

// ── Panel stat (small label + large value) ──
function Stat({ label, value, minor, wide }: { label: string; value: ReactNode; minor?: boolean; wide?: boolean }) {
  return (
    <div className={`od-stat${wide ? ' od-stat--wide' : ''}`}>
      <span className="od-label">{label}</span>
      <span className={`od-stat__value${minor ? ' od-stat__value--minor' : ''}`}>{value}</span>
    </div>
  );
}

function OrderDetailLoading() {
  return (
    <div className="order-detail-loading" aria-busy="true" aria-label="Loading order details">
      <div className="order-detail-loading__row order-detail-loading__row--header">
        {Array.from({ length: 8 }).map((_, index) => <div key={index} className="app-skeleton" />)}
      </div>
      {Array.from({ length: 10 }).map((_, rowIndex) => (
        <div key={rowIndex} className="order-detail-loading__row">
          {Array.from({ length: 8 }).map((__, cellIndex) => <div key={cellIndex} className="app-skeleton" />)}
        </div>
      ))}
    </div>
  );
}

// ── Unified Filter (Status + Group in one bar) ──
function UnifiedFilter({
  status, prefix, onChange
}: {
  status: string, prefix: string, onChange: (s: string, p: string) => void
}) {
  const mainOpts = ['Pending', 'Finish', 'Export', 'ALL'];
  const groupOpts = ['BBC', 'BBF', 'BBQ', 'BBR', 'BBE'];

  const [isOpen, setIsOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    if (isOpen) document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [isOpen]);

  const activeIsGroup = prefix !== 'ALL';

  return (
    <div className="order-detail-segmented" style={{ display: 'flex', background: 'var(--color-surface-1)', padding: '4px', borderRadius: '8px', border: '1px solid var(--color-border-light)' }}>
      {mainOpts.map(o => {
        const active = (prefix === 'ALL' && status.toLowerCase() === o.toLowerCase());
        return (
          <button
            key={o}
            onClick={() => onChange(o, 'ALL')}
            style={{
              padding: '6px 14px', borderRadius: '8px', fontSize: '0.75rem', fontWeight: 800, border: 'none',
              background: active ? 'var(--color-surface-0)' : 'transparent',
              color: active ? 'var(--color-text-primary)' : 'var(--color-text-secondary)',
              boxShadow: active ? '0 2px 8px color-mix(in srgb, var(--color-surface-900) 6%, transparent), 0 0 0 1px var(--color-border-light)' : 'none',
              cursor: 'pointer', transition: 'all 0.2s', whiteSpace: 'nowrap',
            }}
          >{o === 'ALL' ? 'All' : o}</button>
        );
      })}

      <div className={`relative ${isOpen ? 'z-[9999]' : 'z-[10]'}`} ref={menuRef}>
        <button
          onClick={() => setIsOpen(!isOpen)}
          style={{
            marginLeft: '4px',
            padding: '6px 12px 6px 14px', borderRadius: '8px', fontSize: '0.75rem', fontWeight: 800, border: 'none',
            background: activeIsGroup ? 'var(--color-surface-0)' : 'transparent',
            color: activeIsGroup ? 'var(--color-text-primary)' : 'var(--color-text-secondary)',
            boxShadow: activeIsGroup ? '0 2px 8px color-mix(in srgb, var(--color-surface-900) 6%, transparent), 0 0 0 1px var(--color-border-light)' : 'none',
            cursor: 'pointer', outline: 'none', transition: 'all 0.2s',
            display: 'flex', alignItems: 'center', gap: '6px'
          }}
        >
          {activeIsGroup ? prefix : 'Groups'}
          <ChevronDown size={13} style={{ transform: isOpen ? 'rotate(180deg)' : 'none', transition: 'transform 0.15s ease' }} />
        </button>

        {isOpen && (
          <div className="absolute right-0 mt-2 w-32 rounded-lg border border-[var(--color-border-light)] bg-[var(--color-ui-surface)] p-1.5" style={{ zIndex: 9999, boxShadow: 'var(--shadow-dropdown)' }}>
            {groupOpts.map(o => (
              <button
                key={o}
                onClick={() => { onChange('ALL', o); setIsOpen(false); }}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm transition-colors font-bold ${prefix === o ? "bg-[var(--color-brand-100)] text-[var(--color-brand-600)]" : "text-[var(--color-text-primary)] hover:bg-[var(--color-surface-0)]"}`}
                style={{ border: 'none', cursor: 'pointer', textAlign: 'left' }}
              >
                {o}
                {prefix === o && <div className="w-1.5 h-1.5 rounded-full bg-[var(--color-brand-500)] ml-2 flex-shrink-0" />}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// --- Main Page ----------------------------------------------------------------
export default function OrderDetailPage() {
  const { poNo, ordNo, cust, addr, kind, mat, duedate } = useParams<{ poNo?: string; ordNo?: string; cust?: string; addr?: string; kind?: string; mat?: string; duedate?: string; }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();

  // Back: to the page we came from (PO Tracker with its filters, or the Order List); PO Tracker on a direct link
  const goBack = () => {
    if (location.key !== 'default') navigate(-1);
    else navigate('/po-tracker');
  };

  const [panelOpen, setPanelOpen] = useState(loadPanelOpen);
  const togglePanel = () => {
    setPanelOpen(open => {
      const next = !open;
      try { localStorage.setItem(`${PANEL_KEY}:${currentUserKey()}`, next ? 'open' : 'closed'); } catch { /* storage blocked: applies for this visit */ }
      return next;
    });
  };

  const isGroup = Boolean(cust && addr && kind && mat && duedate);
  const isPo = Boolean(poNo);
  const rawKey = isGroup ? 'Group' : (isPo ? poNo! : ordNo!);

  const initialPreset = VIEW_PARAM_TO_PRESET[searchParams.get('view') ?? ''] || 'Production';
  const [activePreset, setActivePreset] = useState<ColumnPreset | null>(initialPreset);
  const [visibleKeys, setVisibleKeys] = useState<string[]>(COLUMN_GROUP_PRESETS[initialPreset]);
  const [showColPicker, setShowColPicker] = useState(false);
  const [selectedLine, setSelectedLine] = useState<{ line: Record<string, unknown>; index: number } | null>(null);

  const [refreshVersion, setRefreshVersion] = useState(0);
  const [detailState, setDetailState] = useState<{
    key: string;
    detail: OrderDetail | null;
    error: string | null;
  }>({ key: '', detail: null, error: null });
  const [searchTerm, setSearchTerm] = useState('');
  const [activeProcessFilters, setActiveProcessFilters] = useState<string[]>([]);

  // Locked date range (carried from PO Tracker list) + current status filter
  const dateFrom = searchParams.get('dateFrom');
  const dateTo = searchParams.get('dateTo');
  const statusFilter = searchParams.get('status') || 'ALL';
  const prefixFilter = searchParams.get('prefix') || 'ALL';
  const queryKey = searchParams.toString();
  const detailKey = `${rawKey}:${queryKey}:${refreshVersion}`;
  const hasCurrentDetail = detailState.key === detailKey;
  const detail = hasCurrentDetail ? detailState.detail : null;
  const error = hasCurrentDetail ? detailState.error : null;
  const loading = !hasCurrentDetail;

  // ── Global Topbar: Refresh button ──
  const { setTopbarActions } = useTopbarActions();
  const [isSpinning, setIsSpinning] = useState(false);

  const handleReload = useCallback(async () => {
    setIsSpinning(true);
    const minDelay = new Promise((resolve) => setTimeout(resolve, 600));
    try {
      setRefreshVersion((v) => v + 1);
      await minDelay;
    } finally {
      setIsSpinning(false);
    }
  }, []);

  const isRefreshing = isSpinning || loading;

  useEffect(() => {
    setTopbarActions(
      <button
        onClick={handleReload}
        disabled={isRefreshing}
        className="flex items-center justify-center w-9 h-9 rounded-lg border-none bg-transparent text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-2)] hover:text-[var(--color-brand-600)] transition-colors cursor-pointer disabled:cursor-wait disabled:opacity-80"
        title="Refresh Data"
        aria-label="Refresh Data"
      >
        <RefreshCw
          size={18}
          strokeWidth={1.75}
          className={isRefreshing ? 'animate-spin text-[var(--color-brand-600)]' : ''}
        />
      </button>
    );
    return () => setTopbarActions(null);
  }, [setTopbarActions, handleReload, isRefreshing]);

  const updateCombinedFilter = (s: string, p: string) => {
    const params = new URLSearchParams(searchParams);
    params.set('status', s);
    params.set('prefix', p);
    setSearchParams(params, { replace: true });
  };

  const applyPreset = (preset: ColumnPreset) => {
    setActivePreset(preset);
    setVisibleKeys(COLUMN_GROUP_PRESETS[preset]);
  };

  useEffect(() => {
    if (!rawKey) return;
    let cancelled = false;
    const requestParams = new URLSearchParams(queryKey);
    const request = isGroup
      ? fetchOrderByGroup(cust!, decodeURIComponent(addr!), kind!, mat!, duedate!, requestParams) as unknown as Promise<OrderDetail>
      : isPo
        ? fetchOrderByPo(decodeURIComponent(rawKey), requestParams) as unknown as Promise<OrderDetail>
        : fetchOrderDetail(decodeURIComponent(rawKey), requestParams);

    request
      .then(nextDetail => {
        if (!cancelled) setDetailState({ key: detailKey, detail: nextDetail, error: null });
      })
      .catch((requestError: unknown) => {
        if (!cancelled) {
          setDetailState({
            key: detailKey,
            detail: null,
            error: requestError instanceof Error ? requestError.message : 'Failed to load data',
          });
        }
      });
    return () => { cancelled = true; };
  }, [rawKey, isGroup, isPo, cust, addr, kind, mat, duedate, queryKey, detailKey]);

  const h = (detail?.header ?? {}) as unknown as Record<string, unknown>;
  const rawLines = (detail?.lines ?? []) as unknown as Record<string, unknown>[];

  // High-fidelity statistics calculations
  const uniqueOrders = new Set(rawLines.map(l => String(l.OrdNo || l.PONo || '')).filter(Boolean));
  const ordersCount = uniqueOrders.size;
  const totalQtySum = rawLines.reduce((sum, l) => sum + Number(l.TotalQty || l.Qty || 0), 0);
  const totalAmountSum = rawLines.reduce((sum, l) => sum + Number(l.Amount || l.SumAmnt || 0), 0);
  const headerTotalQty = typeof h.TotalQty === 'number' || typeof h.TotalQty === 'string' ? h.TotalQty : totalQtySum;
  const displayAmount = typeof h.TotalAmount === 'number' || typeof h.TotalAmount === 'string'
    ? h.TotalAmount
    : typeof h.SumAmnt === 'number' || typeof h.SumAmnt === 'string' ? h.SumAmnt : totalAmountSum;

  // Filter lines locally
  const lines = rawLines.filter(line => {
    // 1. Keyword search
    if (searchTerm.trim()) {
      const s = searchTerm.toLowerCase();
      if (!Object.values(line).some(v => String(v).toLowerCase().includes(s))) return false;
    }
    // 2. Process active filters (legacy system behavior: filter rows that have quantity in checked processes)
    if (activeProcessFilters.length > 0) {
      for (const key of activeProcessFilters) {
        if (Number(line[key] || 0) === 0) return false;
      }
    }
    return true;
  });

  // Order type: OrdHD.OrdKind NEW = New Order, anything else (REP) = Replen. Counted per order, from the
  // lines (a PO can mix both); the header value is the fallback for an older server response.
  const kindByOrder = new Map<string, boolean>();
  rawLines.forEach(l => {
    const ord = String(l.OrdNo ?? '');
    if (ord && l.OrdKind != null && !kindByOrder.has(ord)) kindByOrder.set(ord, String(l.OrdKind).trim().toUpperCase() === 'NEW');
  });
  const newOrders = [...kindByOrder.values()].filter(Boolean).length;
  const replenOrders = kindByOrder.size - newOrders;
  const headerKind = h.OrdKind != null && String(h.OrdKind).trim() !== '' ? String(h.OrdKind).trim().toUpperCase() : null;
  const orderKinds: { label: string; isNew: boolean; count?: number }[] = kindByOrder.size > 0
    ? [
      ...(newOrders > 0 ? [{ label: 'New Order', isNew: true, count: replenOrders > 0 ? newOrders : undefined }] : []),
      ...(replenOrders > 0 ? [{ label: 'Replen', isNew: false, count: newOrders > 0 ? replenOrders : undefined }] : []),
    ]
    : headerKind ? [{ label: headerKind === 'NEW' ? 'New Order' : 'Replen', isNew: headerKind === 'NEW' }] : [];

  // Columns with one value for every shown line (see SHARED_CANDIDATE_KEYS)
  const sharedColumns = lines.length < 2 ? [] : SHARED_CANDIDATE_KEYS
    .map(key => ORDER_DETAIL_COLUMNS_BY_KEY[key])
    .filter(col => col && (col.locked || visibleKeys.includes(col.key)))
    .map(col => ({ col, values: new Set(lines.map(l => formatColumnValue(col, l[col.key]))) }))
    .filter(x => x.values.size === 1)
    .map(x => ({ key: x.col.key, label: x.col.label, value: [...x.values][0] }));

  // Calculate process summaries like the old system (sum of quantities for each production process)
  const LEGACY_SUMMARY_KEYS = [
    'StoneQty', 'FindingQty', 'WaxQty', 'CastQty', 'ControlQty', 
    'GrindQty', 'SolderQty', 'FilingQty', 'SetQty', 'PolishQty', 
    'PlatingQty', 'FQCQty'
  ];
  
  const processSummaries = ORDER_DETAIL_COLUMNS
    .filter(c => c.group === 'production' && LEGACY_SUMMARY_KEYS.includes(c.key))
    .map(col => {
      const sum = lines.reduce((acc, l) => acc + Number(l[col.key] || 0), 0);
      return { ...col, sum };
    });

  const pageTitle = isGroup
    ? String(h.PONo || 'Group Detail')
    : (isPo ? String(h.PONo || decodeURIComponent(rawKey)) : decodeURIComponent(rawKey));

  return (
    <div className="app-page order-detail-page">
      <PageHeader
        breadcrumb={BREADCRUMBS.ORDER_DETAIL(pageTitle)}
        contentLayout="workspace"
      />

      {/* Option 3 (2026-11-30): summary + process checkboxes on the left, toolbar + table on the right */}
      <div className={`od-layout${panelOpen ? '' : ' is-collapsed'}`}>
        <aside className="od-side" aria-label="Order summary">
          <div className="od-side__strip">
            <button type="button" className="od-icon-btn od-collapse-btn" onClick={togglePanel} title="Show the summary panel" aria-label="Show the summary panel" aria-expanded={false}>
              <PanelLeftOpen size={16} />
            </button>
            <button type="button" className="od-icon-btn od-back" onClick={goBack} title="Back" aria-label="Back">
              <ChevronLeft size={16} />
            </button>
            <span className="od-side__strip-title">{pageTitle}</span>
          </div>

          <div className="od-side__content">
            <div className="od-side__top">
              <button type="button" className="od-icon-btn od-back" onClick={goBack} title="Back to the previous page">
                <ChevronLeft size={16} /> Back
              </button>
              <button type="button" className="od-icon-btn od-collapse-btn" onClick={togglePanel} title="Hide the panel (wider table)" aria-label="Hide the summary panel" aria-expanded={true}>
                <PanelLeftClose size={16} />
              </button>
            </div>

            <div className="od-title">
              <span className="od-label">
                {isGroup ? (searchParams.get('po') ? 'Purchase Order' : 'Grouped Orders') : (isPo ? 'Purchase Order' : 'Order Document')}
              </span>
              <span className="od-title__value">{pageTitle}</span>
              {orderKinds.length > 0 && (
                <span className="od-kinds">
                  {orderKinds.map(k => (
                    <span key={k.label} className={`od-kind${k.isNew ? ' od-kind--new' : ''}`}>
                      {k.label}{k.count !== undefined && <b>{k.count}</b>}
                    </span>
                  ))}
                </span>
              )}
            </div>

            <div className="od-stats">
              {loading && !detail ? (
                [0, 1, 2, 3].map(i => (
                  <div key={i} className={`od-stat${i === 2 ? ' od-stat--wide' : ''}`}>
                    <span className="app-skeleton" style={{ width: 48, height: 10, borderRadius: 4 }} />
                    <span className="app-skeleton" style={{ width: i === 2 ? 110 : 56, height: 20, borderRadius: 4 }} />
                  </div>
                ))
              ) : (
                <>
                  <Stat label="Customer" value={String(h.CustCode ?? '-')} />
                  <Stat label="Orders" value={<>{ordersCount.toLocaleString()}<span className="od-stat__unit">docs</span></>} />
                  <Stat wide label="Total Qty" value={<>{fQty(headerTotalQty)}<span className="od-stat__unit">pcs</span></>} />
                  <Stat wide minor label="Amount (USD)" value={`$${fAmt(displayAmount)}`} />
                </>
              )}
            </div>

            {dateFrom && dateTo && (
              <div className="od-stat">
                <span className="od-label">Date range (from PO Tracker)</span>
                <span className="od-range">{dateFrom} → {dateTo}</span>
              </div>
            )}

            {sharedColumns.some(c => c.key !== 'CustCode') && (
              <div className="od-shared">
                <span className="od-label">Same for all lines</span>
                {sharedColumns.filter(c => c.key !== 'CustCode').map(c => (
                  <div key={c.key} className="od-shared__row">
                    <span className="od-shared__label">{c.label}</span>
                    <span className="od-shared__value">{c.value}</span>
                  </div>
                ))}
              </div>
            )}

            {/* Pending by process: tick to keep only lines with a quantity in every ticked process (legacy behavior) */}
            <div className="od-process">
              <div className="od-process__head">
                <span className="od-label">Pending by process</span>
                {activeProcessFilters.length > 0 && (
                  <button type="button" className="od-process__clear" onClick={() => setActiveProcessFilters([])}>Clear</button>
                )}
              </div>
              <div className="od-process__list">
                {processSummaries.map(p => {
                  const isActive = activeProcessFilters.includes(p.key);
                  return (
                    <label key={p.key} className={`od-process__item${isActive ? ' is-on' : ''}`}>
                      <input
                        type="checkbox"
                        checked={isActive}
                        onChange={(e) => {
                          if (e.target.checked) setActiveProcessFilters(prev => [...prev, p.key]);
                          else setActiveProcessFilters(prev => prev.filter(k => k !== p.key));
                        }}
                      />
                      <span className="od-process__name">{p.label}</span>
                      <span className={`od-process__sum${p.sum < 0 ? ' is-neg' : ''}`}>{p.sum.toLocaleString()}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          </div>
        </aside>

        <section className="od-main">
          <div className="od-toolbar">
            <div className="od-toolbar__group">
              <div className="od-toolbar__field">
                <span className="od-label">View</span>
                <ErpSegmentedControl<string>
                  ariaLabel="Column view"
                  value={activePreset ?? ''}
                  onChange={(v) => applyPreset(v as ColumnPreset)}
                  options={PRESET_BUTTONS.map(t => ({ value: t.key, label: t.label.replace(' View', '').replace(' Details', '') }))}
                />
              </div>
              <div className="od-toolbar__field">
                <span className="od-label">Filter</span>
                <UnifiedFilter
                  status={statusFilter}
                  prefix={prefixFilter}
                  onChange={updateCombinedFilter}
                />
              </div>
            </div>
            <div className="od-toolbar__group">
              <div className="od-search">
                <Search size={15} />
                <input
                  type="text"
                  placeholder="Search items, metals, plating..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  aria-label="Search lines"
                />
              </div>
              <ErpButton variant="secondary" icon={<Layers size={14} />} onClick={() => setShowColPicker(true)}>
                Columns
              </ErpButton>
            </div>
          </div>

          {error && (
            <div className="od-error"><AlertTriangle size={16} /> {error}</div>
          )}

          <div className="od-table-region">
            {loading ? (
              <OrderDetailLoading />
            ) : lines.length === 0 ? (
              <div className="od-empty">
                <Package size={28} style={{ margin: '0 auto 14px', opacity: 0.35 }} />
                <div style={{ fontSize: 'var(--erp-text-section)', fontWeight: 700 }}>No item data available</div>
                <div style={{ fontSize: 'var(--erp-text-control)', marginTop: '4px' }}>Try adjusting the status filter, the process ticks or the search</div>
              </div>
            ) : (
              <OrderLineTable
                lines={lines}
                visibleKeys={visibleKeys}
                hiddenKeys={sharedColumns.map(c => c.key)}
                onRowClick={(line, index) => setSelectedLine({ line, index })}
              />
            )}
          </div>
        </section>
      </div>

      {/* View Columns Modal */}
      <OrderDetailCustomViewModal
        isOpen={showColPicker}
        onClose={() => setShowColPicker(false)}
        initialVisibleKeys={visibleKeys}
        initialPreset={activePreset || 'Production'}
        onApply={(keys) => {
          setVisibleKeys(keys);
          setActivePreset(null);
        }}
      />

      {/* Line Detail Drawer */}
      {selectedLine && (
        <LineDetailDrawer
          line={selectedLine.line}
          index={selectedLine.index}
          onClose={() => setSelectedLine(null)}
          onSaved={(updated) => setSelectedLine((prev) => (prev ? { ...prev, line: updated } : prev))}
        />
      )}

      <style>{`
        @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
        @keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } }
        @keyframes zoomIn { from { transform: scale(0.95); opacity: 0; } to { transform: scale(1); opacity: 1; } }
      `}</style>
    </div>
  );
}
