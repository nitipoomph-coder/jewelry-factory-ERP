// src/components/orderDetail/LineDetailDrawer.tsx
// Right-side slide-over opened by clicking a row in OrderLineTable (option A, 2026-12-01): only what the
// table and the left panel do not already show — big photo, remarks (the only place to edit them),
// the fields that have no table column, and the production steps that still hold a quantity.
// Flat layout: one surface, section labels and hairlines. An empty value shows a grey dash.
import { useEffect, useState } from 'react';
import { X, Pencil } from 'lucide-react';
import { updateOrderRemarks } from '../../services/poTrackerAPI';
import { ORDER_DETAIL_COLUMNS } from '../../config/orderDetailColumns';
import { formatV, formatColumnValue } from './format';
import { psPhotoUrl, attachPhotoFallback } from '../../utils/photoUrl';
import { useToast } from '../../contexts/ToastContext';
import './LineDetailDrawer.css';

const PRODUCTION_COLS = ORDER_DETAIL_COLUMNS.filter((c) => c.group === 'production');

interface Remarks {
  RecRemark: string;
  EnaRemark: string;
  CryRemark: string;
  AsmRemark: string;
  ShfRemark: string;
  PkRemark: string;
  ProdRemark: string;
}

const REMARK_FIELDS: { key: keyof Remarks; label: string }[] = [
  { key: 'RecRemark', label: 'Receive' },
  { key: 'EnaRemark', label: 'Enamel' },
  { key: 'CryRemark', label: 'Crystal' },
  { key: 'AsmRemark', label: 'Assembly' },
  { key: 'ShfRemark', label: 'Shelf' },
  { key: 'PkRemark', label: 'Pack' },
  { key: 'ProdRemark', label: 'Production' },
];

const readRemarks = (line: Record<string, unknown>): Remarks => ({
  RecRemark: (line.RecRemark as string) || '',
  EnaRemark: (line.EnaRemark as string) || '',
  CryRemark: (line.CryRemark as string) || '',
  AsmRemark: (line.AsmRemark as string) || '',
  ShfRemark: (line.ShfRemark as string) || '',
  PkRemark: (line.PkRemark as string) || '',
  ProdRemark: (line.ProdRemark as string) || '',
});

const isBlank = (v: unknown) => v == null || String(v).trim() === '' || String(v).trim() === '—';

// One label/value row; a missing value is a grey dash so the row stays in place
function Row({ label, value }: { label: string; value: unknown }) {
  const empty = isBlank(value);
  return (
    <div className="ldd-row">
      <span className="ldd-row__label">{label}</span>
      <span className={`ldd-row__value${empty ? ' is-empty' : ''}`}>{empty ? '—' : String(value)}</span>
    </div>
  );
}

interface LineDetailDrawerProps {
  line: Record<string, unknown>;
  index: number;
  onClose: () => void;
  onSaved: (updated: Record<string, unknown>) => void;
}

export default function LineDetailDrawer({ line, index, onClose, onSaved }: LineDetailDrawerProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [remarks, setRemarks] = useState<Remarks>(() => readRemarks(line));
  const [isSaving, setIsSaving] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [isImageOpen, setIsImageOpen] = useState(false);
  const { showToast } = useToast();

  // Photo from the network share only (PS first, CAD on error)
  const itemNo = line.ItemNo as string | undefined;
  const photoUrl = itemNo ? psPhotoUrl(itemNo) : '';

  // Only the remarks changed here are sent: the others may be older than what another department has saved since
  const saved = readRemarks(line);
  const changed: Partial<Remarks> = Object.fromEntries(
    REMARK_FIELDS.filter(({ key }) => remarks[key] !== saved[key]).map(({ key }) => [key, remarks[key]]),
  );
  const hasChanges = Object.keys(changed).length > 0;

  // Unsaved remarks: closing asks first instead of dropping the typing
  const requestClose = () => {
    if (isEditing && hasChanges) setConfirmClose(true);
    else onClose();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (isImageOpen) setIsImageOpen(false);
      else if (isEditing && hasChanges) setConfirmClose(true);
      else onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [isImageOpen, isEditing, hasChanges, onClose]);

  const handleSave = async () => {
    if (!hasChanges) {
      setIsEditing(false);
      return;
    }
    setIsSaving(true);
    try {
      await updateOrderRemarks({
        OrdNo: String(line.OrdNo),
        LineNo: Number(line.LineNo),
        ...changed,
      });
      setIsEditing(false);
      setConfirmClose(false);

      // Direct-mutation update, same pattern the old card used — `lines` isn't behind a
      // memoized derivation that would miss this, and the search filter re-runs every render.
      Object.assign(line, changed);
      onSaved(line);

      showToast(`Remarks for ${String(line.OrdNo ?? '')} line ${String(line.LineNo ?? index + 1)} saved.`, 'success');
    } catch (err) {
      console.error('Failed to save remarks:', err);
      showToast('Failed to save remarks. Please try again.', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleCancel = () => {
    setRemarks(readRemarks(line));
    setIsEditing(false);
    setConfirmClose(false);
  };

  // Steps that still hold a quantity (0 = nothing waiting there)
  const activeSteps = PRODUCTION_COLS.filter((col) => Number(line[col.key] || 0) !== 0);

  const silverWt = isBlank(line.SilverWt) ? null : `${String(line.SilverWt)} g`;
  const finishWt = isBlank(line.FinishWt) ? null : `${String(line.FinishWt)} g`;
  const lineLabel = line.LineNo != null && String(line.LineNo) !== '' ? String(line.LineNo) : String(index + 1);

  return (
    <>
      <div className="ldd-scrim" onClick={requestClose} />
      <aside className="ldd" role="dialog" aria-modal="true" aria-label={`Line ${lineLabel} details`} onClick={(e) => e.stopPropagation()}>
        <header className="ldd-head">
          <div className="ldd-head__text">
            <span className="ldd-head__meta">{String(line.OrdNo ?? '')} · Line {lineLabel}</span>
            <span className="ldd-head__item">{itemNo || 'Unknown item'}</span>
          </div>
          <button type="button" className="ldd-close" onClick={requestClose} aria-label="Close">
            <X size={18} />
          </button>
        </header>

        {confirmClose && (
          <div className="ldd-confirm" role="alert">
            <span>The remarks are not saved yet.</span>
            <div className="ldd-confirm__actions">
              <button type="button" className="ldd-btn" onClick={() => setConfirmClose(false)}>Keep editing</button>
              <button type="button" className="ldd-btn ldd-btn--danger" onClick={() => { handleCancel(); onClose(); }}>Discard</button>
            </div>
          </div>
        )}

        <div className="ldd-body custom-scrollbar">
          <button
            type="button"
            className="ldd-photo"
            onClick={() => photoUrl && setIsImageOpen(true)}
            disabled={!photoUrl}
            title={photoUrl ? 'Click to enlarge' : undefined}
          >
            {photoUrl ? (
              <img key={itemNo} src={photoUrl} alt={itemNo} loading="lazy" onError={(e) => attachPhotoFallback(e, itemNo)} />
            ) : (
              <span className="ldd-photo__none">No photo</span>
            )}
          </button>
          {!isBlank(line.ItemDesc) && <p className="ldd-desc">{String(line.ItemDesc)}</p>}

          {/* Remarks — the only place to edit them, so they come first */}
          <section className="ldd-section">
            <div className="ldd-section__head">
              <span className="ldd-label">Remarks</span>
              {!isEditing ? (
                <button type="button" className="ldd-btn" onClick={() => setIsEditing(true)}>
                  <Pencil size={12} /> Edit
                </button>
              ) : (
                <div className="ldd-section__actions">
                  <button type="button" className="ldd-btn" onClick={handleCancel} disabled={isSaving}>Cancel</button>
                  <button type="button" className="ldd-btn ldd-btn--primary" onClick={handleSave} disabled={!hasChanges || isSaving}>
                    {isSaving ? 'Saving…' : 'Save'}
                  </button>
                </div>
              )}
            </div>
            {!isEditing ? (
              REMARK_FIELDS.map((f) => <Row key={f.key} label={f.label} value={line[f.key]} />)
            ) : (
              REMARK_FIELDS.map((f) => (
                <label key={f.key} className="ldd-row ldd-row--edit">
                  <span className="ldd-row__label">{f.label}</span>
                  <input
                    type="text"
                    className="ldd-input"
                    value={remarks[f.key]}
                    onChange={(e) => setRemarks((prev) => ({ ...prev, [f.key]: e.target.value }))}
                    placeholder="—"
                  />
                </label>
              ))
            )}
            <Row label="Order remark" value={line.OrdRemark} />
          </section>

          {/* Fields with no column in the line table */}
          <section className="ldd-section">
            <span className="ldd-label">More details</span>
            <Row label="Silver Wt." value={silverWt} />
            <Row label="Finish Wt." value={finishWt} />
            <Row label="Invoice No." value={line.InvoiceNo} />
            <Row label="Invoice Date" value={isBlank(line.InvoiceDate) ? null : formatV('InvoiceDate', line.InvoiceDate)} />
            <Row label="AWB" value={line.AWB} />
          </section>

          {/* Production: only steps with a quantity; the full list is the Production view of the table */}
          <section className="ldd-section">
            <span className="ldd-label">Production (steps with a quantity)</span>
            {activeSteps.length === 0 ? (
              <p className="ldd-note">No quantity waiting in any step.</p>
            ) : (
              <div className="ldd-steps">
                {activeSteps.map((col) => {
                  const raw = line[col.key];
                  return (
                    <div key={col.key} className="ldd-step">
                      <span className="ldd-step__label">{col.label}</span>
                      <span className={`ldd-step__value${Number(raw) < 0 ? ' is-neg' : ''}`}>{formatColumnValue(col, raw)}</span>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </aside>

      {/* Photo lightbox */}
      {isImageOpen && photoUrl && (
        <div className="ldd-lightbox" onClick={() => setIsImageOpen(false)}>
          <button type="button" className="ldd-lightbox__close" onClick={() => setIsImageOpen(false)} aria-label="Close photo">
            <X size={28} />
          </button>
          <img
            onClick={(e) => e.stopPropagation()}
            src={psPhotoUrl(itemNo)}
            alt={`${itemNo} photo`}
            loading="lazy"
            onError={(e) => attachPhotoFallback(e, itemNo)}
          />
        </div>
      )}
    </>
  );
}
