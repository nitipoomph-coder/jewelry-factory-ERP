/** First-load skeleton: same footprint as the KPI strip + four board columns, so nothing shifts when data lands. */
export function MaterialReadinessSkeleton() {
  return (
    <div className="flex flex-col gap-3 min-h-0" aria-busy="true" aria-label="Loading material readiness">
      <div className="app-skeleton" style={{ height: 18, width: 'min(620px, 90%)', borderRadius: 4 }} />
      <div className="grid border-y border-[var(--color-border-light)]" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="flex flex-col gap-1.5 px-3 py-2">
            <div className="app-skeleton" style={{ height: 12, width: '70%', borderRadius: 3 }} />
            <div className="app-skeleton" style={{ height: 22, width: 56, borderRadius: 3 }} />
            <div className="app-skeleton" style={{ height: 10, width: '85%', borderRadius: 3 }} />
          </div>
        ))}
      </div>
      <div className="app-skeleton" style={{ height: 16, width: 'min(520px, 80%)', borderRadius: 4 }} />
      <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))' }}>
        {Array.from({ length: 4 }).map((_, c) => (
          <div key={c} className={`flex flex-col px-3 ${c > 0 ? 'border-l border-[var(--color-border-light)]' : ''}`}>
            <div className="app-skeleton" style={{ height: 16, width: '60%', borderRadius: 3, marginBottom: 12 }} />
            {Array.from({ length: 4 }).map((_, r) => (
              <div key={r} className="flex gap-3 py-2.5 border-b border-[var(--color-border-light)]">
                <div className="app-skeleton shrink-0" style={{ width: 56, height: 56, borderRadius: 6 }} />
                <div className="flex flex-col gap-1.5 flex-1">
                  <div className="app-skeleton" style={{ height: 12, width: '55%', borderRadius: 3 }} />
                  <div className="app-skeleton" style={{ height: 10, width: '75%', borderRadius: 3 }} />
                  <div className="app-skeleton" style={{ height: 10, width: '65%', borderRadius: 3 }} />
                  <div className="app-skeleton" style={{ height: 10, width: '85%', borderRadius: 3 }} />
                </div>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
