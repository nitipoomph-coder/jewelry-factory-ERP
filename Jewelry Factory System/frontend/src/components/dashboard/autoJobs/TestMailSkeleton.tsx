import './testMail.css';

const ROWS = [0, 1, 2, 3];

/**
 * First load of the Test Mail page: the mails on the left, and on the right the name, the note, the strip with the buttons and the mail area.
 * The address strip above draws itself while it is read, so it is not part of this.
 */
export function TestMailSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-label="Loading the mails" className="testmail-layout">
      <div className="testmail-jobs__list">
        {ROWS.map(row => (
          <div key={row} className="flex items-center gap-3 px-2 py-2.5 border-b border-[var(--color-border-light)]">
            <div className="app-skeleton shrink-0" style={{ width: 32, height: 22, borderRadius: 4 }} />
            <div className="flex flex-1 flex-col gap-2">
              <div className="app-skeleton" style={{ height: 13, width: '70%', borderRadius: 4 }} />
              <div className="app-skeleton" style={{ height: 11, width: '85%', borderRadius: 4 }} />
            </div>
          </div>
        ))}
      </div>
      <div className="testmail-work">
        <div className="flex flex-col gap-1 pb-3">
          <div className="app-skeleton" style={{ height: 24, width: 'min(320px, 70%)', borderRadius: 4 }} />
          <div className="app-skeleton testmail-skeleton__holds" style={{ borderRadius: 4 }} />
          <div className="app-skeleton testmail-skeleton__rules" style={{ borderRadius: 4 }} />
        </div>
        <div className="testmail-action">
          <div className="app-skeleton testmail-action__clawd" style={{ width: 80, height: 55, borderRadius: 4 }} />
          <div className="testmail-skeleton__say flex flex-col gap-1.5">
            <div className="app-skeleton" style={{ height: 18, width: 'min(240px, 80%)', borderRadius: 4 }} />
            <div className="app-skeleton" style={{ height: 16, width: 'min(420px, 95%)', borderRadius: 4 }} />
          </div>
          <div className="testmail-action__buttons testmail-skeleton__buttons app-skeleton" style={{ borderRadius: 6 }} />
        </div>
        <div className="testmail-viewer pt-3">
          <div className="app-skeleton flex-1" style={{ borderRadius: 4 }} />
        </div>
      </div>
    </div>
  );
}
