import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Icon } from './Icon';

export type MenuItem =
  | { kind?: 'action'; label: string; onSelect(): void; danger?: boolean; disabled?: boolean }
  | { kind: 'check'; label: string; checked: boolean; onSelect(): void; disabled?: boolean }
  | { kind: 'heading'; label: string }
  | { kind: 'separator' };

/**
 * A "⋯" button that opens a short list of actions. Keeps rarely used actions out of the way.
 * Keyboard: Enter/Space/ArrowDown open it, arrows move, Escape closes and returns focus to the button.
 */
export function Menu({ label, items, trigger }: { label: string; items: MenuItem[]; trigger?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [up, setUp] = useState(false);
  const [alignLeft, setAlignLeft] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();

  const positionMenu = () => {
    const r = button.current?.getBoundingClientRect();
    if (!r) return;
    setUp(window.innerHeight - r.bottom < 320 && r.top > window.innerHeight - r.bottom);
    const spaceLeft = r.right;
    const spaceRight = window.innerWidth - r.left;
    setAlignLeft(spaceLeft < 240 && spaceRight > spaceLeft);
  };

  const focusables = () => [...(list.current?.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]:not(:disabled)') ?? [])];

  useEffect(() => {
    if (!open) return;
    focusables()[0]?.focus();
    const onDown = (e: MouseEvent) => {
      if (!list.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) button.current?.focus();
  };

  const onKey = (e: KeyboardEvent) => {
    const all = focusables();
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      all[(at + 1) % all.length]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      all[(at - 1 + all.length) % all.length]?.focus();
    } else if (e.key === 'Tab') {
      close(false);
    }
  };

  return (
    <div className="menu">
      <button
        ref={button}
        type="button"
        className="icon-btn"
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => {
          positionMenu();
          setOpen((o) => !o);
        }}
        onKeyDown={(e) => {
          if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !open) {
            e.preventDefault();
            positionMenu();
            setOpen(true);
          }
        }}
      >
        {trigger ?? <Icon name="more" />}
      </button>
      {open && (
        <div className={`menu-list ${up ? 'menu-up' : ''} ${alignLeft ? 'menu-left' : ''}`} role="menu" id={id} aria-label={label} ref={list} onKeyDown={onKey}>
          {items.map((item, i) => {
            if (item.kind === 'separator') return <div key={i} className="menu-sep" role="separator" />;
            if (item.kind === 'heading') return <div key={i} className="menu-heading">{item.label}</div>;
            const check = item.kind === 'check';
            return (
              <button
                key={i}
                type="button"
                role={check ? 'menuitemcheckbox' : 'menuitem'}
                aria-checked={check ? item.checked : undefined}
                className={`menu-item ${!check && item.danger ? 'menu-danger' : ''}`}
                disabled={item.disabled}
                onClick={() => {
                  close();
                  item.onSelect();
                }}
              >
                {check && <span className="menu-mark">{item.checked ? <Icon name="check" size={16} /> : null}</span>}
                {item.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
