import { useState, useRef, useEffect } from 'react';
import { Ban, Check, ChevronDown } from 'lucide-react';
import { PO_EXCLUSION_OPTIONS, type PoExclusionId } from '../../../config/poExclusions';
import './OrderExcludeFilter.css';

interface OrderExcludeFilterProps {
  excluded: PoExclusionId[];
  onApply: (next: PoExclusionId[]) => void;
}

// Filter bar control: leave out orders by PO value. Default = nothing left out (the legacy system's numbers).
// The choice is staged inside the popover and sent with Apply, because every change reloads the page data
// (on Sales Summary the whole page, filter bar included, shows its skeleton while it loads).
export function OrderExcludeFilter({ excluded, onApply }: OrderExcludeFilterProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<PoExclusionId[]>(excluded);
  const wrapperRef = useRef<HTMLDivElement>(null);

  // Close on a click outside or on Escape; the staged choice is dropped
  useEffect(() => {
    if (!open) return;
    function handleClickOutside(event: MouseEvent) {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) setOpen(false);
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const isActive = excluded.length > 0;
  const isChanged = draft.length !== excluded.length || draft.some(id => !excluded.includes(id));

  const toggleOpen = () => {
    if (!open) setDraft(excluded); // start from what is applied now
    setOpen(prev => !prev);
  };
  const toggleDraft = (id: PoExclusionId) => {
    setDraft(prev => (prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]));
  };
  const apply = () => {
    // Keep the fixed option order so the URL and the request are the same for the same choice
    onApply(PO_EXCLUSION_OPTIONS.map(option => option.id).filter(id => draft.includes(id)));
    setOpen(false);
  };
  const clearAll = () => {
    onApply([]);
    setOpen(false);
  };

  return (
    <div style={{ position: 'relative' }} ref={wrapperRef}>
      <button
        type="button"
        className="order-exclude-trigger"
        data-active={isActive}
        aria-haspopup="true"
        aria-expanded={open}
        onClick={toggleOpen}
      >
        <Ban size={14} style={{ color: isActive ? 'inherit' : 'var(--color-brand-500)' }} />
        <span>Exclude: <strong>{isActive ? excluded.length : 'None'}</strong></span>
        <ChevronDown size={14} style={{ color: isActive ? 'inherit' : 'var(--color-text-tertiary)' }} />
      </button>

      {open && (
        <div className="sales-summary-popover order-exclude-popover" role="group" aria-label="Exclude orders by PO">
          <div className="order-exclude-head">
            <span className="order-exclude-title">Exclude Orders</span>
            {isActive && (
              <button type="button" className="order-exclude-clear" onClick={clearAll}>Clear</button>
            )}
          </div>
          <div className="order-exclude-list">
            {PO_EXCLUSION_OPTIONS.map(option => {
              const on = draft.includes(option.id);
              return (
                <button
                  key={option.id}
                  type="button"
                  className="order-exclude-option"
                  aria-pressed={on}
                  onClick={() => toggleDraft(option.id)}
                >
                  <span className="order-exclude-box" aria-hidden="true">{on && <Check size={12} strokeWidth={3} />}</span>
                  <span className="order-exclude-text">
                    <span className="order-exclude-label">{option.label}</span>
                    <span className="order-exclude-hint">{option.hint}</span>
                  </span>
                </button>
              );
            })}
          </div>
          <p className="order-exclude-note">Default counts every order, the same as the old system.</p>
          <button type="button" className="order-exclude-apply" disabled={!isChanged} onClick={apply}>Apply</button>
        </div>
      )}
    </div>
  );
}
