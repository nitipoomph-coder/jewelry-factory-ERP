import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import './jobPanel.css';

export interface JobTab<T extends string> {
  id: T;
  label: string;
  icon: ReactNode;
  panel: ReactNode;
  /** A small mark: something on this tab wants a look */
  alert?: boolean;
}

interface JobTabsProps<T extends string> {
  label: string;
  tabs: JobTab<T>[];
  active: T;
  /** Tabs opened so far. They stay on the page (hidden), so a run that works or a list that was read is still there after a tab change. */
  opened: T[];
  onOpen: (id: T) => void;
}

/** Text tabs with one underline, the only line of the panel. Arrow keys move, Enter opens: some tabs read live data, so moving past them must not start a read. */
export function JobTabs<T extends string>({ label, tabs, active, opened, onOpen }: JobTabsProps<T>) {
  const base = useId();
  const listRef = useRef<HTMLDivElement>(null);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const buttons = [...(listRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? [])];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    const to = e.key === 'ArrowRight' ? at + 1 : e.key === 'ArrowLeft' ? at - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1 : null;
    if (to === null) return;
    e.preventDefault();
    buttons[(to + buttons.length) % buttons.length].focus();
  };

  return (
    <>
      <div ref={listRef} role="tablist" aria-label={label} className="job-tabs content-scrollbar" onKeyDown={onKeyDown}>
        {tabs.map(tab => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={`${base}-${tab.id}`}
            aria-controls={`${base}-${tab.id}-panel`}
            aria-selected={tab.id === active}
            tabIndex={tab.id === active ? 0 : -1}
            onClick={() => onOpen(tab.id)}
            className="job-tab"
          >
            {tab.icon}
            {tab.label}
            {tab.alert && <span className="job-tab__alert"><span className="sr-only">(needs a look)</span></span>}
          </button>
        ))}
      </div>
      {tabs.map(tab => (
        <div
          key={tab.id}
          role="tabpanel"
          id={`${base}-${tab.id}-panel`}
          aria-labelledby={`${base}-${tab.id}`}
          hidden={tab.id !== active}
          className="job-tabpanel"
        >
          {(tab.id === active || opened.includes(tab.id)) && tab.panel}
        </div>
      ))}
    </>
  );
}
