/** First-load skeleton: same footprint as the summary line, the five age cells and the first table rows. */
export function AgingSkeleton() {
  return (
    <div role="status" className="flex flex-col gap-3 min-h-0" aria-busy="true" aria-label="Loading aging report">
      <div className="app-skeleton" style={{ height: 18, width: 'min(520px, 90%)', borderRadius: 4 }} />
      <div className="grid border-y border-[var(--color-border-light)]" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))' }}>
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="flex flex-col gap-1.5 px-3 py-2.5">
            <div className="app-skeleton" style={{ height: 12, width: '60%', borderRadius: 3 }} />
            <div className="app-skeleton" style={{ height: 22, width: 56, borderRadius: 3 }} />
            <div className="app-skeleton" style={{ height: 10, width: '80%', borderRadius: 3 }} />
          </div>
        ))}
      </div>
      <div className="app-skeleton" style={{ height: 32, width: 180, borderRadius: 6 }} />
      <div className="flex flex-col">
        <div className="bg-[var(--color-table-header)]" style={{ height: 36 }} />
        {Array.from({ length: 8 }).map((_, r) => (
          <div key={r} className="flex gap-4 py-2.5 border-b border-[var(--color-border-light)]">
            <div className="app-skeleton" style={{ height: 14, width: '22%', borderRadius: 3 }} />
            <div className="app-skeleton" style={{ height: 14, width: '14%', borderRadius: 3 }} />
            <div className="app-skeleton" style={{ height: 14, width: '18%', borderRadius: 3 }} />
            <div className="app-skeleton" style={{ height: 14, width: '12%', borderRadius: 3 }} />
            <div className="app-skeleton" style={{ height: 14, width: '10%', borderRadius: 3 }} />
          </div>
        ))}
      </div>
    </div>
  );
}
