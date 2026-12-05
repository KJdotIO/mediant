import { useEffect, useRef } from "react";

interface Props {
  open: boolean;
  onClose: () => void;
}

const GROUPS: ReadonlyArray<{ title: string; items: ReadonlyArray<{ keys: readonly string[]; label: string }> }> = [
  {
    title: "Playing",
    items: [
      { keys: ["A", "K"], label: "Play notes on your computer keyboard" },
      { keys: ["Z", "X"], label: "Shift computer keyboard octave down or up" },
      { keys: ["Esc"], label: "Clear held notes, exit Focus mode, or close windows" },
    ],
  },
  {
    title: "Recording & playback",
    items: [
      { keys: ["R"], label: "Start or stop recording a take" },
      { keys: ["Space"], label: "Play or pause the active take" },
      { keys: ["L"], label: "Toggle A/B phrase loop during playback" },
      { keys: ["[", "]"], label: "Set loop In or Out at the current playhead" },
    ],
  },
  {
    title: "Interface",
    items: [
      { keys: ["/"], label: "Open or close Chord lookup" },
      { keys: ["←", "→"], label: "Step through inversions in Chord lookup" },
      { keys: ["Shift", "F"], label: "Toggle Focus mode" },
      { keys: ["?"], label: "Show or hide keyboard shortcuts" },
    ],
  },
];

/** Centered matte #171717 keyboard shortcuts reference, opened with `?`. */
export function ShortcutsModal({ open, onClose }: Props) {
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, onClose]);

  return (
    <>
      <div className="settings-scrim" data-open={open} aria-hidden="true" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Keyboard shortcuts"
        className="shortcuts-modal"
        data-open={open}
        aria-hidden={!open}
        inert={!open}
      >
        <div className="shortcuts-head">
          <h2 className="settings-heading">Keyboard shortcuts</h2>
          <button ref={closeRef} type="button" className="icon-button" onClick={onClose} aria-label="Close shortcuts">
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M4 4l8 8M12 4l-8 8" />
            </svg>
          </button>
        </div>
        <div className="shortcuts-body">
          {GROUPS.map((group) => (
            <section key={group.title} className="shortcuts-group">
              <h3 className="shortcuts-group-title">{group.title}</h3>
              <ul className="shortcuts-list">
                {group.items.map((item) => (
                  <li key={item.label} className="shortcut-row">
                    <span className="shortcut-label">{item.label}</span>
                    <span className="shortcut-keys">
                      {item.keys.map((k) => (
                        <kbd key={k}>{k}</kbd>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </>
  );
}
