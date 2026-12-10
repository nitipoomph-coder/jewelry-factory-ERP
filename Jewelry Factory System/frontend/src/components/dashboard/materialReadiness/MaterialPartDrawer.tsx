import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { MATERIAL_BUCKET_BY_ID, MATERIAL_TONE_COLOR } from '../../../config/materialBuckets';
import type { MaterialFilterBasis, MaterialLine, MaterialLinePart, MaterialPart } from '../../../types/materialForecast';
import { fittingPhotoUrl } from '../../../utils/photoUrl';
import { MaterialItemPhoto } from './MaterialItemPhoto';
import { MaterialPhotoLightbox, type LightboxPhoto } from './MaterialPhotoLightbox';
import { daysLeftText, dueLabel, fmtDate, fmtDateShort, fmtQty, partKey, partListStatus } from './materialFormat';

interface MaterialPartDrawerProps {
  part: MaterialPart;
  /** Order lines in the current view; the ones that use this part are listed */
  lines: MaterialLine[];
  basis: MaterialFilterBasis;
  /** A line drawer is open above this one: Escape then belongs to it */
  suspended: boolean;
  onOpenLine: (line: MaterialLine) => void;
  onClose: () => void;
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-[length:var(--erp-text-control)] font-bold">{label}</dt>
      <dd className="m-0 text-[var(--color-text-primary)]">{children}</dd>
    </div>
  );
}

interface UsingLine {
  line: MaterialLine;
  lp: MaterialLinePart;
}

/** Right-hand drawer: who needs this part, in due-date order, and who gets stock first. Rendered above the top bar. */
export function MaterialPartDrawer({ part, lines, basis, suspended, onOpenLine, onClose }: MaterialPartDrawerProps) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const [zoom, setZoom] = useState<LightboxPhoto | null>(null);
  const st = partListStatus(part);

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  useEffect(() => {
    // Escape closes the enlarged photo first, then the drawer (unless a line drawer is on top)
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || suspended) return;
      if (zoom) setZoom(null); else onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, zoom, suspended]);

  // Same order the allocation uses: earliest due first, ties by order and line
  const using = useMemo(() => {
    const key = partKey(part);
    const out: UsingLine[] = [];
    for (const line of lines) {
      const lp = line.parts.find(p => partKey(p) === key);
      if (lp) out.push({ line, lp });
    }
    return out.sort((a, b) => {
      if (a.line.due !== b.line.due) {
        if (!a.line.due) return 1;
        if (!b.line.due) return -1;
        return a.line.due < b.line.due ? -1 : 1;
      }
      return a.line.ordNo.localeCompare(b.line.ordNo) || a.line.ordLineNo - b.line.ordLineNo;
    });
  }, [lines, part]);

  const unit = part.unit ? <span className="text-[var(--color-text-tertiary)]"> {part.unit.toLowerCase()}</span> : null;

  return createPortal(
    <>
      <div className="fixed inset-0 z-[996] bg-[var(--color-overlay-scrim)]" onClick={onClose} aria-hidden="true" />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={`Part ${part.code}`}
        className="fixed top-0 right-0 bottom-0 z-[997] flex flex-col w-[min(620px,100vw)] bg-[var(--color-ui-surface)] border-l border-[var(--color-border-default)] shadow-[var(--shadow-panel)]"
      >
        <header className="flex items-start gap-3 px-4 pt-4 pb-3 border-b border-[var(--color-border-light)]">
          {part.kind === 'finding' && (
            <button
              type="button"
              onClick={() => setZoom({ src: fittingPhotoUrl(part.code), title: part.code, desc: part.desc })}
              aria-label={`Enlarge photo of ${part.code}`}
              className="shrink-0 p-0 bg-transparent border-0 cursor-zoom-in"
            >
              <MaterialItemPhoto partCode={part.code} size={96} width={128} />
            </button>
          )}
          <div className="flex-1 min-w-0 flex flex-col gap-0.5">
            <span className="text-[length:var(--erp-text-control)] font-bold" style={{ color: MATERIAL_TONE_COLOR[st.tone] }} title={st.title}>{st.text}</span>
            <h2 className="m-0 text-[length:var(--erp-text-section)] font-bold text-[var(--color-text-primary)]">
              {part.code}
              {part.kind === 'packaging' && <span className="ml-2 text-[length:var(--erp-text-dense)] font-normal text-[var(--color-text-tertiary)]">packaging</span>}
            </h2>
            {part.desc && <span className="text-[length:var(--erp-text-body)] text-[var(--color-text-secondary)] break-words">{part.desc}</span>}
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
          <dl className="m-0 grid gap-x-6 gap-y-2" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))' }}>
            <Fact label="On hand">{part.viaPo ? <span title="Labels are bought per order: stock is not used">n/a (per order PO)</span> : <>{fmtQty(part.balance)}{unit}</>}</Fact>
            <Fact label="Open need (all orders)">{fmtQty(part.openNeed)}{unit}</Fact>
            <Fact label="Missing (all orders)">
              <span style={{ color: part.shortage > 0 && !part.noBaseline ? MATERIAL_TONE_COLOR.bad : undefined, fontWeight: part.shortage > 0 && !part.noBaseline ? 700 : 400 }}>
                {part.noBaseline || part.shortage <= 0 ? '—' : fmtQty(part.shortage)}
              </span>
              {part.shortage > 0 && !part.noBaseline && unit}
            </Fact>
            <Fact label="PO open">
              {part.incomingOpen > 0 ? <>{fmtQty(part.incomingOpen)}{unit}{part.nextEta && <> · from {fmtDate(part.nextEta)}</>}</> : '—'}
              {part.incomingOverdue > 0 && (
                <div className="font-semibold" style={{ color: MATERIAL_TONE_COLOR.bad }}>
                  {fmtQty(part.incomingOverdue)} overdue since {fmtDate(part.overdueEta)}
                </div>
              )}
            </Fact>
          </dl>

          <p className="m-0 text-[length:var(--erp-text-dense)] text-[var(--color-text-tertiary)]">
            The figures above cover all open orders. Stock goes to the earliest {dueLabel(basis).toLowerCase()} first. The list shows only the {fmtQty(using.length)} lines in the current view.
          </p>

          {using.length === 0 ? (
            <p className="m-0">No order line in the current view uses this part.</p>
          ) : (
            <table className="w-full border-collapse text-[length:var(--erp-text-body)]">
              <thead>
                <tr className="text-left text-[length:var(--erp-text-control)] text-[var(--color-text-secondary)] border-b border-[var(--color-border-default)]">
                  <th scope="col" className="py-1.5 pr-3 font-bold">Order · Line</th>
                  <th scope="col" className="py-1.5 pr-3 font-bold">{dueLabel(basis)}</th>
                  <th scope="col" className="py-1.5 pr-3 font-bold text-right">Need</th>
                  <th scope="col" className="py-1.5 pr-3 font-bold text-right">Gets</th>
                  <th scope="col" className="py-1.5 font-bold text-right" title="Pieces still missing after stock is shared out by due date">Missing</th>
                </tr>
              </thead>
              <tbody>
                {using.map(({ line, lp }) => {
                  const def = MATERIAL_BUCKET_BY_ID[line.bucket];
                  const short = lp.shortage > 0 && !lp.unverified;
                  return (
                    <tr key={`${line.ordNo}:${line.ordLineNo}`} className="border-b border-[var(--color-border-light)] align-baseline">
                      <td className="py-2 pr-3 whitespace-nowrap">
                        <span aria-hidden="true" className="inline-block w-2 h-2 rounded-full mr-2" style={{ background: def.color }} />
                        <span className="sr-only">{def.label}: </span>
                        <button
                          type="button"
                          onClick={() => onOpenLine(line)}
                          className="bg-transparent border-0 p-0 font-semibold text-[var(--color-ui-interactive)] cursor-pointer hover:underline"
                        >
                          {line.ordNo} · {line.ordLineNo}
                        </button>
                        <div className="text-[length:var(--erp-text-dense)] text-[var(--color-text-tertiary)]">{line.itemNo} · {fmtQty(line.itemQty)} pcs</div>
                      </td>
                      <td className="py-2 pr-3 whitespace-nowrap">
                        {fmtDateShort(line.due)}
                        <div className="text-[length:var(--erp-text-dense)]" style={{ color: line.overdue ? MATERIAL_TONE_COLOR.bad : 'var(--color-text-tertiary)', fontWeight: line.overdue ? 700 : 400 }}>
                          {daysLeftText(line)}
                        </div>
                      </td>
                      <td className="py-2 pr-3 text-right whitespace-nowrap">{fmtQty(lp.need)}</td>
                      <td className="py-2 pr-3 text-right whitespace-nowrap">{lp.unverified ? 'n/a' : fmtQty(lp.allocated)}</td>
                      <td className="py-2 text-right whitespace-nowrap font-bold" style={{ color: short ? MATERIAL_TONE_COLOR.bad : undefined }}>
                        {short ? fmtQty(lp.shortage) : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </aside>

      {zoom && <MaterialPhotoLightbox photo={zoom} onClose={() => setZoom(null)} />}
    </>,
    document.body,
  );
}
