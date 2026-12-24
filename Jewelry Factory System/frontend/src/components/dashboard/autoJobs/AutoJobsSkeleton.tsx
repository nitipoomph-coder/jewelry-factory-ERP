/**
 * First-load skeleton: same footprint as the page now: the summary band, the Routines list on the left, and on the right the job header,
 * round line, facts, step row, recipient row, Run now panel, the Test Mail panel (address line, address field, one row per job) and the history area.
 */
export function AutoJobsSkeleton() {
  return (
    <div role="status" className="flex flex-col gap-3 flex-1 min-h-0" aria-busy="true" aria-label="Loading auto jobs">
      <div className="app-skeleton" style={{ height: 64, borderRadius: 4 }} />
      <div className="autojobs-layout">
        <div className="flex flex-col gap-2">
          <div className="app-skeleton" style={{ height: 22, width: 90, borderRadius: 4 }} />
          <div className="app-skeleton" style={{ height: 52, borderRadius: 4 }} />
        </div>
        <div className="flex flex-col gap-3 min-w-0">
          <div className="app-skeleton" style={{ height: 24, width: 'min(360px, 80%)', borderRadius: 4 }} />
          <div className="app-skeleton" style={{ height: 22, width: 'min(160px, 40%)', borderRadius: 4 }} />
          <div className="app-skeleton" style={{ height: 36, borderRadius: 4 }} />
          <div className="app-skeleton" style={{ height: 20, width: 'min(520px, 90%)', borderRadius: 4 }} />
          <div className="app-skeleton" style={{ height: 20, width: 'min(420px, 80%)', borderRadius: 4 }} />
          <div className="app-skeleton" style={{ height: 32, width: 'min(320px, 70%)', borderRadius: 4 }} />
          <div className="app-skeleton" style={{ height: 292, borderRadius: 4 }} />
          <div className="app-skeleton" style={{ height: 196, borderRadius: 4 }} />
          <div className="app-skeleton flex-1" style={{ minHeight: 160, borderRadius: 4 }} />
        </div>
      </div>
    </div>
  );
}
