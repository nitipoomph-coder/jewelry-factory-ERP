// src/pages/OrderDetailPage.tsx
import { useState, useEffect, useRef, useCallback, type ReactNode } from 'react';
import { useParams, useSearchParams, useNavigate, useLocation } from 'react-router-dom';
import { AlertTriangle, ChevronDown, ChevronLeft, Search, Package, DollarSign, RefreshCw, Layers, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import PageHeader from '../components/layout/PageHeader';
import { BREADCRUMBS } from '../config/breadcrumbs';
import { fetchOrderDetail, fetchOrderByPo, fetchOrderByGroup, DetailNotFoundError, type OrderDetail } from '../services/poTrackerAPI';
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

// Order-number groups offered by the Groups menu (first 3 letters of OrdNo)
const GROUP_PREFIXES = ['BBC', 'BBF', 'BBQ', 'BBR', 'BBE'];

// One detail request, shared by the page load and the "which groups have lines" check
type DetailRoute = { isGroup: boolean; isPo: boolean; rawKey: string; cust?: string; addr?: string; kind?: string; mat?: string; duedate?: string };
function requestDetail(r: DetailRoute, params: URLSearchParams): Promise<OrderDetail> {
  if (r.isGroup) return fetchOrderByGroup(r.cust!, decodeURIComponent(r.addr!), r.kind!, r.mat!, r.duedate!, params) as unknown as Promise<OrderDetail>;
  if (r.isPo) return fetchOrderByPo(decodeURIComponent(r.rawKey), params) as unknown as Promise<OrderDetail>;
  return fetchOrderDetail(decodeURIComponent(r.rawKey), params);
}

// Groups that a Group = All read covers. Mirror of buildDetailFilters in backend/routes/poTracker.js:
// other groups (BBF, and BBQ unless Date = All) are not in that read, so their count is unknown and
// they are never greyed out.
const ALL_READ_PREFIXES = ['BBC', 'BBS', 'BBE', 'BBL', 'BBR', 'BBT', 'BBP'];
const ALL_READ_PREFIXES_ALL_DATES = ['BBC', 'BBQ', 'BBP', 'BBK', 'BBS', 'BBE', 'BBL', 'BBR', 'BBT'];

type StatusKey = 'Pending' | 'Finish' | 'Export';
// Which filters have lines, from one read with Group = All and Status = All (orders, not lines)
type Availability = {
  total: number;
  byGroup: Record<string, number>;
  known: string[]; // groups whose count is known (0 = greyed out)
  byStatus: Record<StatusKey, number> | null; // null = older server without the status fields
};

function summarizeAvailability(lines: Record<string, unknown>[], dateType: string | null): Availability {
  const firstLineByOrder = new Map<string, Record<string, unknown>>();
  lines.forEach(l => {
    const o = String(l.OrdNo ?? '').trim();
    if (o && !firstLineByOrder.has(o)) firstLineByOrder.set(o, l);
  });
  const byGroup: Record<string, number> = {};
  const byStatus: Record<StatusKey, number> = { Pending: 0, Finish: 0, Export: 0 };
  firstLineByOrder.forEach((l, o) => {
    const g = o.slice(0, 3).toUpperCase();
    byGroup[g] = (byGroup[g] ?? 0) + 1;
    // Same rules as the server: Pending = CloseStatus <> 'Y' (NULL is neither), Finish = 'Y', Export = OrdStatus 'E'
    const close = l.CloseStatus == null ? null : String(l.CloseStatus).trim().toUpperCase();
    if (close !== null && close !== 'Y') byStatus.Pending += 1;
    if (close === 'Y') byStatus.Finish += 1;
    if (String(l.OrdStatus ?? '').trim().toUpperCase() === 'E') byStatus.Export += 1;
  });
  const hasStatus = lines.length === 0 || 'CloseStatus' in lines[0];
  return {
    total: firstLineByOrder.size,
    byGroup,
    known: dateType === 'All' ? ALL_READ_PREFIXES_ALL_DATES : ALL_READ_PREFIXES,
    byStatus: hasStatus ? byStatus : null,
  };
}

// ── "No lines" message (option 3, 2026-11-30): a filter that finds nothing is not an error. When a group
// is chosen, it lists the groups that do have orders (from the Group = All read) to click. ──
function NoLinesState({ noun, prefix, status, avail, onPick, onAllStatuses, onBack }: {
  noun: string;
  prefix: string;
  status: string;
  avail: Availability | 'loading' | null;
  onPick: (group: string) => void;
  onAllStatuses: () => void;
  onBack: () => void;
}) {
  const statusLabel = status.toUpperCase() === 'ALL' ? 'All' : status;
  const icon = <Search size={30} strokeWidth={1.5} className="od-nolines__icon" aria-hidden="true" />;
  if (prefix !== 'ALL') {
    const counted = avail !== 'loading' && avail !== null ? avail : null;
    const hasUncounted = GROUP_PREFIXES.some(g => g !== prefix && !(counted?.known.includes(g) ?? false));
    return (
      <div className="od-nolines" role="status">
        {icon}
        <h3>No {prefix} orders in this {noun}</h3>
        {avail === 'loading' ? (
          <p>Checking the other groups…</p>
        ) : counted && counted.total === 0 && !hasUncounted ? (
          <>
            <p>No lines in any group of this {noun}.</p>
            <div className="od-nolines__actions"><ErpButton variant="secondary" onClick={onBack}>Back</ErpButton></div>
          </>
        ) : (
          <>
            <p>Pick another group. Grey groups have no orders in this {noun}.</p>
            <div className="od-nolines__groups">
              <button type="button" className="od-group-chip" onClick={() => onPick('ALL')}>
                All groups{counted && <b>{counted.total}</b>}
              </button>
              {GROUP_PREFIXES.map(g => {
                const known = g === prefix || (counted?.known.includes(g) ?? false);
                const n = g === prefix ? 0 : (counted?.byGroup[g] ?? 0);
                const current = g === prefix;
                return (
                  <button
                    key={g}
                    type="button"
                    className={`od-group-chip${known && n === 0 ? ' is-zero' : ''}${current ? ' is-current' : ''}`}
                    disabled={known && n === 0}
                    title={known ? undefined : 'Not counted in advance. Click to check.'}
                    onClick={() => onPick(g)}
                  >
                    {g}{known && <b>{n}</b>}
                  </button>
                );
              })}
            </div>
          </>
        )}
      </div>
    );
  }
  if (statusLabel !== 'All') {
    return (
      <div className="od-nolines" role="status">
        {icon}
        <h3>No {statusLabel} lines in this {noun}</h3>
        <p>The lines of this {noun} have another status.</p>
        <div className="od-nolines__actions"><ErpButton variant="primary" onClick={onAllStatuses}>Show all statuses</ErpButton></div>
      </div>
    );
  }
  return (
    <div className="od-nolines" role="status">
      {icon}
      <h3>This {noun} has no lines</h3>
      <p>Nothing was found for it in the order system.</p>
      <div className="od-nolines__actions"><ErpButton variant="secondary" onClick={onBack}>Back</ErpButton></div>
    </div>
  );
}

// ── Unified Filter (Status + Group in one bar). A status or group with no orders is greyed out and
// cannot be clicked (protection, 2026-12-01); unknown counts stay clickable. ──
function UnifiedFilter({
  status, prefix, onChange, avail, noun
}: {
  status: string, prefix: string, onChange: (s: string, p: string) => void, avail: Availability | null, noun: string
}) {
  const mainOpts = ['Pending', 'Finish', 'Export', 'ALL'];
  const groupOpts = GROUP_PREFIXES;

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
  const statusCount = (o: string) => (o === 'ALL' || !avail?.byStatus ? null : avail.byStatus[o as StatusKey]);
  const groupCount = (g: string) => (avail && avail.known.includes(g) ? (avail.byGroup[g] ?? 0) : null);

  return (
    <div className="order-detail-segmented" style={{ display: 'flex', background: 'var(--color-surface-1)', padding: '4px', borderRadius: '8px', border: '1px solid var(--color-border-light)' }}>
      {mainOpts.map(o => {
        const active = (prefix === 'ALL' && status.toLowerCase() === o.toLowerCase());
        const empty = !active && statusCount(o) === 0;
        return (
          <button
            key={o}
            onClick={() => onChange(o, 'ALL')}
            disabled={empty}
            title={empty ? `No ${o} orders in this ${noun}` : undefined}
            style={{
              padding: '6px 14px', borderRadius: '8px', fontSize: '0.75rem', fontWeight: 800, border: 'none',
              background: active ? 'var(--color-surface-0)' : 'transparent',
              color: active ? 'var(--color-text-primary)' : empty ? 'var(--color-text-quaternary)' : 'var(--color-text-secondary)',
              boxShadow: active ? '0 2px 8px color-mix(in srgb, var(--color-surface-900) 6%, transparent), 0 0 0 1px var(--color-border-light)' : 'none',
              cursor: empty ? 'not-allowed' : 'pointer', transition: 'all 0.2s', whiteSpace: 'nowrap',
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
          <div className="absolute right-0 mt-2 w-36 rounded-lg border border-[var(--color-border-light)] bg-[var(--color-ui-surface)] p-1.5" style={{ zIndex: 9999, boxShadow: 'var(--shadow-dropdown)' }}>
            {groupOpts.map(o => {
              const n = groupCount(o);
              const empty = prefix !== o && n === 0;
              return (
                <button
                  key={o}
                  onClick={() => { onChange('ALL', o); setIsOpen(false); }}
                  disabled={empty}
                  title={empty ? `No ${o} orders in this ${noun}` : undefined}
                  className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm transition-colors font-bold ${prefix === o ? "bg-[var(--color-brand-100)] text-[var(--color-brand-600)]" : empty ? "text-[var(--color-text-quaternary)]" : "text-[var(--color-text-primary)] hover:bg-[var(--color-surface-0)]"}`}
                  style={{ border: 'none', cursor: empty ? 'not-allowed' : 'pointer', textAlign: 'left' }}
                >
                  {o}
                  <span className="flex items-center gap-2">
                    {n !== null && <span className="tabular-nums text-xs font-semibold">{n}</span>}
                    {prefix === o && <div className="w-1.5 h-1.5 rounded-full bg-[var(--color-brand-500)] flex-shrink-0" />}
                  </span>
                </button>
              );
            })}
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
    notFound: boolean;
  }>({ key: '', detail: null, error: null, notFound: false });
  // Which statuses / groups have orders (Group = All, Status = All read), keyed by everything else in the URL
  const [availState, setAvailState] = useState<{ key: string; avail: Availability | null }>({ key: '', avail: null });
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
  const notFound = hasCurrentDetail && detailState.notFound;
  const loading = !hasCurrentDetail;
  const dateType = searchParams.get('dateType');

  // Filter availability (group and PO pages only: the single-order route ignores Status and Group)
  const canCheckAvail = isGroup || isPo;
  const availQuery = (() => {
    const p = new URLSearchParams(queryKey);
    p.set('status', 'ALL');
    p.set('prefix', 'ALL');
    return p.toString();
  })();
  const availKey = `${rawKey}:${availQuery}:${refreshVersion}`;
  const currentIsAllAll = (searchParams.get('status') ?? '').toUpperCase() === 'ALL' && prefixFilter === 'ALL';
  const availLoaded = availState.key === availKey;
  const availability: Availability | null = (() => {
    if (!canCheckAvail || !availLoaded || !availState.avail) return null;
    const a = availState.avail;
    // The current group with Status = All is counted by the page read itself (also BBF / BBQ)
    if (prefixFilter === 'ALL' || statusFilter.toUpperCase() !== 'ALL' || !hasCurrentDetail || error) return a;
    const n = notFound ? 0 : new Set(((detail?.lines ?? []) as unknown as Record<string, unknown>[]).map(l => String(l.OrdNo ?? '').trim()).filter(Boolean)).size;
    return { ...a, byGroup: { ...a.byGroup, [prefixFilter]: n }, known: a.known.includes(prefixFilter) ? a.known : [...a.known, prefixFilter] };
  })();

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
    requestDetail({ isGroup, isPo, rawKey, cust, addr, kind, mat, duedate }, new URLSearchParams(queryKey))
      .then(nextDetail => {
        if (cancelled) return;
        setDetailState({ key: detailKey, detail: nextDetail, error: null, notFound: false });
        if (currentIsAllAll) setAvailState({ key: availKey, avail: summarizeAvailability((nextDetail.lines ?? []) as unknown as Record<string, unknown>[], dateType) });
      })
      .catch((requestError: unknown) => {
        if (!cancelled) {
          const isNotFound = requestError instanceof DetailNotFoundError;
          setDetailState({
            key: detailKey,
            detail: null,
            error: isNotFound ? null : requestError instanceof Error ? requestError.message : 'Failed to load data',
            notFound: isNotFound,
          });
          if (currentIsAllAll) setAvailState({ key: availKey, avail: isNotFound ? summarizeAvailability([], dateType) : null });
        }
      });
    return () => { cancelled = true; };
  }, [rawKey, isGroup, isPo, cust, addr, kind, mat, duedate, queryKey, detailKey, currentIsAllAll, availKey, dateType]);

  // Another filter is on: read once with Group = All and Status = All to know which filters have orders
  // (read-only; once per PO and date range, not on every filter click).
  useEffect(() => {
    if (!canCheckAvail || currentIsAllAll || availLoaded) return;
    let cancelled = false;
    requestDetail({ isGroup, isPo, rawKey, cust, addr, kind, mat, duedate }, new URLSearchParams(availQuery))
      .then(d => {
        if (!cancelled) setAvailState({ key: availKey, avail: summarizeAvailability((d.lines ?? []) as unknown as Record<string, unknown>[], dateType) });
      })
      .catch((e: unknown) => {
        // Nothing at all = every known filter is empty; a real failure = grey nothing
        if (!cancelled) setAvailState({ key: availKey, avail: e instanceof DetailNotFoundError ? summarizeAvailability([], dateType) : null });
      });
    return () => { cancelled = true; };
  }, [canCheckAvail, currentIsAllAll, availLoaded, availQuery, availKey, dateType, rawKey, isGroup, isPo, cust, addr, kind, mat, duedate]);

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
    ? String(h.PONo || searchParams.get('po') || 'Group Detail')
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
                  <Stat label="Customer" value={String(h.CustCode ?? cust ?? '—')} />
                  {/* No lines (filter found nothing): a dash, not a misleading 0 */}
                  <Stat label="Orders" value={notFound ? '—' : <>{ordersCount.toLocaleString()}<span className="od-stat__unit">docs</span></>} />
                  <Stat wide label="Total Qty" value={notFound ? '—' : <>{fQty(headerTotalQty)}<span className="od-stat__unit">pcs</span></>} />
                  <Stat wide minor label="Amount (USD)" value={notFound ? '—' : `$${fAmt(displayAmount)}`} />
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
            {!notFound && (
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
            )}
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
                  avail={availability}
                  noun={isGroup || isPo ? 'PO' : 'order'}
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
            ) : notFound ? (
              <NoLinesState
                noun={isGroup || isPo ? 'PO' : 'order'}
                prefix={prefixFilter}
                status={statusFilter}
                avail={canCheckAvail && !availLoaded ? 'loading' : availability}
                onPick={(g) => updateCombinedFilter('ALL', g)}
                onAllStatuses={() => updateCombinedFilter('ALL', 'ALL')}
                onBack={goBack}
              />
            ) : lines.length === 0 ? (
              // Lines exist but the search box or the process ticks hide them all
              <div className="od-nolines" role="status">
                <Search size={30} strokeWidth={1.5} className="od-nolines__icon" aria-hidden="true" />
                <h3>{searchTerm.trim() ? `No lines match “${searchTerm.trim()}”` : rawLines.length === 0 ? 'No lines to show' : 'No lines in the ticked processes'}</h3>
                {rawLines.length > 0 && (
                  <p>
                    {rawLines.length.toLocaleString()} {rawLines.length === 1 ? 'line is' : 'lines are'} hidden by
                    {searchTerm.trim() && activeProcessFilters.length > 0 ? ' the search and the process ticks' : searchTerm.trim() ? ' the search' : ' the process ticks'}.
                  </p>
                )}
                <div className="od-nolines__actions">
                  {searchTerm.trim() && <ErpButton variant="primary" onClick={() => setSearchTerm('')}>Clear search</ErpButton>}
                  {activeProcessFilters.length > 0 && <ErpButton variant="secondary" onClick={() => setActiveProcessFilters([])}>Clear process ticks</ErpButton>}
                </div>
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
