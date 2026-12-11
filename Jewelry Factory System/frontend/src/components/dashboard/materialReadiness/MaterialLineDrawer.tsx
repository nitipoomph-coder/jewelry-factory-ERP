import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { MATERIAL_BUCKET_BY_ID, MATERIAL_TONE_COLOR } from '../../../config/materialBuckets';
import type { MaterialFilterBasis, MaterialLine, MaterialLinePart } from '../../../types/materialForecast';
import { fittingPhotoUrl, psPhotoUrl } from '../../../utils/photoUrl';
import { MaterialItemPhoto } from './MaterialItemPhoto';
import { MaterialPhotoLightbox, type LightboxPhoto } from './MaterialPhotoLightbox';
import { MaterialStandardSection } from './MaterialStandardSection';
import { baselineWhy, customerGroupLabel, daysLeftText, dueMargin, fmtDate, fmtDateShort, fmtQty, lacksPackagingRecord, NO_PACKAGING_RECORD_HINT, NOT_IN_PK_HINT, packagingNotInPk, waitsOnOverduePo } from './materialFormat';

interface MaterialLineDrawerProps {
  line: MaterialLine;
  today: string;
  /** Which due date the page is using (days left count from it) */
  basis: MaterialFilterBasis;
  /** Packaging is read (Material is not "Findings") */
  showPackaging: boolean;
  onClose: () => void;
}

/** Short status of one part; the reason for "not verified" is in the tooltip */
function partStatus(p: MaterialLinePart): { text: string; title?: string; color: string; rank: number } {
  if (p.inHouse) {
    return { text: 'Made in-house', title: 'The factory makes this label itself, so no purchase order is expected', color: MATERIAL_TONE_COLOR.ok, rank: 3 };
  }
  if (p.viaPo && p.shortage <= 0 && !p.unverified) {
    return {
      text: p.arrived ? `Arrived ${fmtDateShort(p.arrived)}` : 'Arrived',
      title: `Label PO ${p.poDoc ?? ''} has arrived`.replace('  ', ' '),
      color: MATERIAL_TONE_COLOR.ok,
      rank: 3,
    };
  }
  if (p.viaPo && p.shortage > 0 && p.incomingCovered && !p.eta) {
    return { text: 'PO open, no date', title: `Label PO ${p.poDoc ?? ''} has not arrived and has no expected date`, color: MATERIAL_TONE_COLOR.warn, rank: 1 };
  }
  if (p.shortage > 0 && !p.unverified) {
    if (p.incomingCovered && p.eta) {
      return { text: `PO ${fmtDateShort(p.eta)}`, title: `PO arrives ${fmtDate(p.eta)}`, color: MATERIAL_TONE_COLOR.warn, rank: 1 };
    }
    if (waitsOnOverduePo(p)) {
      return {
        text: `PO overdue since ${fmtDateShort(p.overduePoEta)}`,
        title: `${fmtQty(p.overduePoQty)} still open on overdue POs (first due ${fmtDate(p.overduePoEta)}); not counted as arriving`,
        color: MATERIAL_TONE_COLOR.bad,
        rank: 0,
      };
    }
    return { text: p.incomingQty > 0 ? 'PO too small' : 'No PO', color: MATERIAL_TONE_COLOR.bad, rank: 0 };
  }
  if (p.unverified) {
    return { text: 'Not verified', title: baselineWhy(p.baselineReason), color: MATERIAL_TONE_COLOR.warn, rank: 2 };
  }
  return { text: 'OK', color: MATERIAL_TONE_COLOR.ok, rank: 3 };
}

/** Right-hand drawer: the parts of one order line, problems first. Rendered above the top bar. */
export function MaterialLineDrawer({ line, today, basis, showPackaging, onClose }: MaterialLineDrawerProps) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const def = MATERIAL_BUCKET_BY_ID[line.bucket];
  // Enlarged photo: the product (header) or one part (table)
  const [zoom, setZoom] = useState<LightboxPhoto | null>(null);

  useEffect(() => {
    closeRef.current?.focus();
    // Escape closes the enlarged photo first, then the drawer
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (zoom) setZoom(null); else onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, zoom]);

  const rows = useMemo(
    () =>
      line.parts
        .map(p => ({ p, st: partStatus(p) }))
        .sort((a, b) => a.st.rank - b.st.rank || a.p.kind.localeCompare(b.p.kind) || a.p.code.localeCompare(b.p.code)),
    [line.parts],
  );

  const ready = line.readyDate ? (line.readyDate <= today ? 'Today' : fmtDate(line.readyDate)) : (line.hasRecipe ? 'Unknown' : '—');
  const margin = dueMargin(line, today);
  // Days left count from the due date the page is using; the other date is shown for information
  const daysLeft = (
    <span style={{ color: line.overdue ? MATERIAL_TONE_COLOR.bad : undefined, fontWeight: line.overdue ? 700 : 400 }}> · {daysLeftText(line)}</span>
  );
  const progress = line.finished ? 'Finished' : line.started ? 'Started' : 'Not started';

  return createPortal(
    <>
      <div className="fixed inset-0 z-[998] bg-[var(--color-overlay-scrim)]" onClick={onClose} aria-hidden="true" />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={`Order line ${line.ordNo} ${line.ordLineNo}`}
        className="fixed top-0 right-0 bottom-0 z-[999] flex flex-col w-[min(560px,100vw)] bg-[var(--color-ui-surface)] border-l border-[var(--color-border-default)] shadow-[var(--shadow-panel)]"
      >
        <header className="flex items-start gap-3 px-4 pt-4 pb-3 border-b border-[var(--color-border-light)]">
          <button
            type="button"
            onClick={() => setZoom({
              src: psPhotoUrl(line.itemNo),
              fallback: `/api/photos/cad/${encodeURIComponent(line.itemNo)}`,
              title: line.itemNo,
              desc: `${line.ordNo} / ${line.ordLineNo} · ${fmtQty(line.itemQty)} pcs`,
            })}
            aria-label={`Enlarge photo of ${line.itemNo}`}
            className="shrink-0 p-0 bg-transparent border-0 cursor-zoom-in"
          >
            <MaterialItemPhoto itemNo={line.itemNo} size={96} />
          </button>
          <div className="flex-1 min-w-0 flex flex-col gap-0.5">
            <span className="text-[length:var(--erp-text-control)] font-bold" style={{ color: def.color }}>{def.label}</span>
            <h2 className="m-0 text-[length:var(--erp-text-section)] font-bold text-[var(--color-text-primary)]">{line.itemNo}</h2>
            <span className="text-[length:var(--erp-text-body)] text-[var(--color-text-secondary)]">
              {line.ordNo} / {line.ordLineNo} · {fmtQty(line.itemQty)} pcs
            </span>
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
          <dl className="m-0 grid gap-x-6 gap-y-2" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
            <div>
              <dt className="text-[length:var(--erp-text-control)] font-bold">Customer</dt>
              <dd className="m-0 text-[var(--color-text-primary)]">
                {line.custCode}
                <div className="text-[var(--color-text-tertiary)]">{customerGroupLabel(line.custCode)}</div>
              </dd>
            </div>
            <div>
              <dt className="text-[length:var(--erp-text-control)] font-bold">Ship to</dt>
              <dd className="m-0 text-[var(--color-text-primary)] break-words">{line.shipTo || '—'}</dd>
            </div>
            <div>
              <dt className="text-[length:var(--erp-text-control)] font-bold">Cust item</dt>
              <dd className="m-0 text-[var(--color-text-primary)] break-words">
                {line.custItem ?? '—'}
                {line.custItem && !line.custItemExact && <div className="text-[var(--color-text-tertiary)]" title="CostDB has no entry for this ship-to; every other ship-to of this customer gives the same code">from another ship-to</div>}
                {!line.custItem && <div className="text-[var(--color-text-tertiary)]">not in CostDB</div>}
              </dd>
            </div>
            <div>
              <dt className="text-[length:var(--erp-text-control)] font-bold">Factory due</dt>
              <dd className="m-0 text-[var(--color-text-primary)]">
                {fmtDateShort(line.factoryDue)}
                {basis === 'factory' && daysLeft}
              </dd>
            </div>
            <div>
              <dt className="text-[length:var(--erp-text-control)] font-bold">Customer due</dt>
              <dd className="m-0 text-[var(--color-text-primary)]">
                {fmtDateShort(line.custDue)}
                {basis === 'customer' && daysLeft}
              </dd>
            </div>
            <div>
              <dt className="text-[length:var(--erp-text-control)] font-bold">Material ready</dt>
              <dd className="m-0 text-[var(--color-text-primary)]">{ready}</dd>
              {margin && <dd className="m-0 font-semibold" style={{ color: MATERIAL_TONE_COLOR[margin.tone] }}>{margin.text}</dd>}
            </div>
            <div>
              <dt className="text-[length:var(--erp-text-control)] font-bold">Progress</dt>
              <dd className="m-0 text-[var(--color-text-primary)]">{progress}</dd>
            </div>
          </dl>

          {rows.length === 0 ? (
            <p className="m-0">{line.hasRecipe ? 'Nothing left to issue.' : 'No findings recipe in FD for this line.'}</p>
          ) : (
            <table className="w-full border-collapse text-[length:var(--erp-text-body)]">
              <thead>
                <tr className="text-left text-[length:var(--erp-text-control)] text-[var(--color-text-secondary)] border-b border-[var(--color-border-default)]">
                  <th scope="col" className="py-1.5 pr-3 font-bold">Part</th>
                  <th scope="col" className="py-1.5 pr-3 font-bold text-right" title="Pieces this line needs of the part">Need</th>
                  <th scope="col" className="py-1.5 pr-3 font-bold text-right" title="Pieces still missing after stock is shared out by due date">Missing</th>
                  <th scope="col" className="py-1.5 font-bold">Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ p, st }) => (
                  <tr key={`${p.kind}:${p.code}`} className="border-b border-[var(--color-border-light)] align-baseline">
                    <td className="py-2 pr-3 min-w-0">
                      <div className="flex items-center gap-2.5">
                        {p.kind === 'finding' && (
                          <button
                            type="button"
                            onClick={() => setZoom({ src: fittingPhotoUrl(p.code), title: p.code, desc: p.desc })}
                            aria-label={`Enlarge photo of ${p.code}`}
                            className="shrink-0 p-0 bg-transparent border-0 cursor-zoom-in"
                          >
                            <MaterialItemPhoto partCode={p.code} size={84} width={112} />
                          </button>
                        )}
                        <div className="min-w-0">
                          <span className="font-semibold text-[var(--color-text-primary)]">{p.code}</span>
                          {p.kind === 'packaging' && <span className="ml-1.5 text-[length:var(--erp-text-dense)] text-[var(--color-text-tertiary)]">packaging</span>}
                          {p.desc && <div className="max-w-[220px] line-clamp-3 break-words text-[length:var(--erp-text-dense)] text-[var(--color-text-tertiary)]" title={p.desc}>{p.desc}</div>}
                        </div>
                      </div>
                    </td>
                    <td className="py-2 pr-3 text-right whitespace-nowrap">{fmtQty(p.need)}{p.unit ? <span className="text-[var(--color-text-tertiary)]"> {p.unit.toLowerCase()}</span> : null}</td>
                    <td className="py-2 pr-3 text-right font-bold whitespace-nowrap" style={{ color: p.shortage > 0 && !p.unverified ? MATERIAL_TONE_COLOR.bad : undefined }}>
                      {p.unverified || p.shortage <= 0 ? '—' : fmtQty(p.shortage)}
                    </td>
                    <td className="py-2 whitespace-nowrap font-semibold" style={{ color: st.color }} title={st.title}>{st.text}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {showPackaging && lacksPackagingRecord(line) && (
            <p className="m-0 text-[length:var(--erp-text-dense)]" style={{ color: MATERIAL_TONE_COLOR.warn }}>
              <strong>Packaging: no record.</strong> {NO_PACKAGING_RECORD_HINT}
            </p>
          )}
          {showPackaging && packagingNotInPk(line) && (
            <p className="m-0 text-[length:var(--erp-text-dense)] text-[var(--color-text-tertiary)]">
              <strong>Packaging: not in PK.</strong> {NOT_IN_PK_HINT}
            </p>
          )}

          {showPackaging && <MaterialStandardSection itemNo={line.itemNo} shipTo={line.shipTo ?? ''} />}
        </div>
      </aside>

      {zoom && <MaterialPhotoLightbox photo={zoom} onClose={() => setZoom(null)} />}
    </>,
    document.body,
  );
}
