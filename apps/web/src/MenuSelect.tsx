import { useEffect, useId, useRef, useState } from "react";

export interface SelectOption {
  value: string;
  label: string;
}

export interface SelectGroup {
  label?: string;
  options: readonly SelectOption[];
}

interface Props {
  /** Small uppercase label shown inside the trigger button, e.g. "Key" or "Sound". */
  label?: string;
  /** Accessible label for the trigger and listbox. */
  ariaLabel: string;
  value: string;
  /** Flat options or grouped sections. */
  groups: readonly SelectGroup[];
  onChange: (value: string) => void;
  /** Compact variant for Settings rows. */
  compact?: boolean;
  /** Lay out named groups side-by-side (e.g. Major & Minor keys). */
  columns?: boolean;
  describedBy?: string | undefined;
}

const GAP = 6;

const CHECK = (
  <svg className="menu-check" viewBox="0 0 14 14" aria-hidden="true">
    <path d="M2.5 7.2 5.6 10.3 11.5 3.8" />
  </svg>
);

const CHEVRON = (
  <svg className="menu-chevron" viewBox="0 0 10 6" aria-hidden="true">
    <path d="M1 1.25 5 4.75 9 1.25" />
  </svg>
);

/**
 * Custom obsidian dropdown built on the native Popover API.
 * Replaces OS-native <select> menus with a crisp, origin-aware menu.
 */
export function MenuSelect({ label, ariaLabel, value, groups, onChange, compact, columns, describedBy }: Props) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);
  const [open, setOpen] = useState(false);

  const flat = groups.flatMap((g) => g.options);
  const current = flat.find((o) => o.value === value)?.label ?? value;

  useEffect(() => {
    const el = menu.current!;
    const onToggle = (event: Event) => {
      const isOpen = (event as ToggleEvent).newState === "open";
      setOpen(isOpen);
      if (isOpen) {
        const selected = el.querySelector<HTMLButtonElement>('[aria-selected="true"]') ?? el.querySelector<HTMLButtonElement>('[role="option"]');
        selected?.focus({ preventScroll: true });
      } else if (el.contains(document.activeElement)) {
        trigger.current?.focus({ preventScroll: true });
      }
    };
    el.addEventListener("toggle", onToggle);
    return () => el.removeEventListener("toggle", onToggle);
  }, []);

  const place = () => {
    const btn = trigger.current;
    const el = menu.current;
    if (!btn || !el) return;
    const b = btn.getBoundingClientRect();
    const w = Math.max(el.offsetWidth, b.width);
    const h = el.offsetHeight;
    const spaceBelow = innerHeight - b.bottom - GAP;
    const openUp = spaceBelow < h && b.top > spaceBelow;
    const top = openUp ? Math.max(GAP, b.top - h - GAP) : Math.min(b.bottom + GAP, innerHeight - h - GAP);
    const left = Math.min(Math.max(GAP, b.right - w), innerWidth - w - GAP);
    el.style.minWidth = `${b.width}px`;
    el.style.top = `${top}px`;
    el.style.left = `${left}px`;
    el.style.transformOrigin = openUp ? "right bottom" : "right top";
  };

  const toggle = () => {
    const el = menu.current!;
    if (wasOpen.current) {
      wasOpen.current = false;
      if (el.matches(":popover-open")) el.hidePopover();
      return;
    }
    if (el.matches(":popover-open")) {
      el.hidePopover();
    } else {
      el.showPopover();
      place();
    }
  };

  const select = (next: string) => {
    onChange(next);
    menu.current?.hidePopover();
    trigger.current?.focus({ preventScroll: true });
  };

  const onMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const items = [...(menu.current?.querySelectorAll<HTMLButtonElement>('[role="option"]') ?? [])];
    if (!items.length) return;
    const activeIndex = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "ArrowDown") {
      event.preventDefault();
      items[(activeIndex + 1 + items.length) % items.length]?.focus();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      items[(activeIndex - 1 + items.length) % items.length]?.focus();
    } else if (event.key === "Home") {
      event.preventDefault();
      items[0]?.focus();
    } else if (event.key === "End") {
      event.preventDefault();
      items[items.length - 1]?.focus();
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      menu.current?.hidePopover();
      trigger.current?.focus({ preventScroll: true });
    }
  };

  const topGroup = columns ? groups.find((g) => !g.label) : undefined;
  const namedGroups = columns ? groups.filter((g) => g.label) : groups;

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={`menu-trigger${compact ? " is-compact" : ""}`}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={id}
        aria-describedby={describedBy}
        onPointerDown={() => (wasOpen.current = open)}
        onClick={toggle}
      >
        {label && <span className="label">{label}</span>}
        <span className="menu-trigger-value">{current}</span>
        {CHEVRON}
      </button>
      <div
        ref={menu}
        id={id}
        popover="auto"
        role="listbox"
        aria-label={ariaLabel}
        className={`menu-popover${columns ? " is-columns" : ""}`}
        onKeyDown={onMenuKeyDown}
      >
        {topGroup && (
          <div className="menu-top">
            {topGroup.options.map((opt) => (
              <button
                key={opt.value}
                type="button"
                role="option"
                className="menu-option"
                aria-selected={opt.value === value}
                onClick={() => select(opt.value)}
              >
                <span>{opt.label}</span>
                {opt.value === value && CHECK}
              </button>
            ))}
          </div>
        )}
        <div className={columns ? "menu-cols" : "menu-list"}>
          {namedGroups.map((group, gi) => (
            <div key={group.label ?? gi} className="menu-group">
              {group.label && <div className="menu-group-label">{group.label}</div>}
              {group.options.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  className="menu-option"
                  aria-selected={opt.value === value}
                  onClick={() => select(opt.value)}
                >
                  <span>{opt.label}</span>
                  {opt.value === value && CHECK}
                </button>
              ))}
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
