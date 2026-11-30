// src/components/dashboard/poTracker/ViewPickerMenu.tsx
// Small menu shown under the mouse when a PO Tracker row is clicked (2026-11-30, replaces the
// centered "Select Intelligence View" dialog). Every item is a real link, so Ctrl / Cmd / middle
// click opens that view in a new tab and the menu stays open for another pick.
// Keys: 1 / 2 / 3 pick a view, Arrow Up / Down move, Enter opens, Esc closes.
import { useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import { BarChart2, DollarSign, Layers } from 'lucide-react';
import './ViewPickerMenu.css';

export type DetailView = 'prod' | 'sales' | 'all';

const VIEW_ITEMS: { view: DetailView; label: string; icon: React.ReactNode }[] = [
  { view: 'prod', label: 'Production', icon: <BarChart2 size={15} /> },
  { view: 'sales', label: 'Sales', icon: <DollarSign size={15} /> },
  { view: 'all', label: 'All columns', icon: <Layers size={15} /> },
];

const EDGE = 8; // keep this far from the window edges

interface ViewPickerMenuProps {
  /** Shown in the menu title, e.g. the PO number of the clicked row. */
  title: string;
  /** Mouse position of the row click (viewport coordinates). */
  anchor: { x: number; y: number };
  hrefFor: (view: DetailView) => string;
  onClose: () => void;
}

export function ViewPickerMenu({ title, anchor, hrefFor, onClose }: ViewPickerMenuProps) {
  const navigate = useNavigate();
  const menuRef = useRef<HTMLDivElement>(null);

  // Place under the mouse; flip up / left when the window has no room (no state, no re-render)
  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    const { width, height } = menu.getBoundingClientRect();
    const below = anchor.y + 6;
    const top = below + height + EDGE <= window.innerHeight ? below : Math.max(EDGE, anchor.y - 6 - height);
    const left = Math.min(Math.max(EDGE, anchor.x - 16), window.innerWidth - width - EDGE);
    menu.style.top = `${top}px`;
    menu.style.left = `${left}px`;
    menu.style.visibility = 'visible';
    menu.querySelector<HTMLAnchorElement>('a')?.focus({ preventScroll: true });
  }, [anchor]);

  // Close on Esc, an outside press, scroll or resize; number keys and arrows inside
  useEffect(() => {
    const items = () => Array.from(menuRef.current?.querySelectorAll<HTMLAnchorElement>('a') ?? []);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); onClose(); return; }
      const pick = ['1', '2', '3'].indexOf(e.key);
      if (pick >= 0 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        onClose();
        navigate(hrefFor(VIEW_ITEMS[pick].view));
        return;
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const list = items();
        const at = list.indexOf(document.activeElement as HTMLAnchorElement);
        const next = e.key === 'ArrowDown' ? (at + 1) % list.length : (at - 1 + list.length) % list.length;
        list[next]?.focus();
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) onClose();
    };
    const onScroll = (e: Event) => {
      if (!menuRef.current?.contains(e.target as Node)) onClose();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onClose);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onClose);
    };
  }, [hrefFor, navigate, onClose]);

  return createPortal(
    <div ref={menuRef} className="po-view-menu" role="menu" aria-label={`Open ${title} as`}>
      <div className="po-view-menu__title">Open <b>{title}</b> as</div>
      {VIEW_ITEMS.map((item, index) => (
        <Link
          key={item.view}
          role="menuitem"
          className="po-view-menu__item"
          to={hrefFor(item.view)}
          onClick={(e) => {
            // A new-tab click keeps the menu open so another view can be opened too
            if (!e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0) onClose();
          }}
        >
          <span className="po-view-menu__icon" aria-hidden="true">{item.icon}</span>
          <span>{item.label}</span>
          <kbd className="po-view-menu__key">{index + 1}</kbd>
        </Link>
      ))}
      <div className="po-view-menu__hint">Ctrl + click: new tab · Esc: close</div>
    </div>,
    document.body,
  );
}
