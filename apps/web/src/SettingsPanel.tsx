import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { MenuSelect, type SelectGroup } from "./MenuSelect.tsx";
import { AudioSource } from "./recording/AudioSource.tsx";
import { Segmented } from "./Segmented.tsx";
import type { Settings } from "./settings.ts";

type TabId = "display" | "audio" | "recording";

const TABS: ReadonlyArray<{ id: TabId; label: string; icon: ReactNode }> = [
  {
    id: "display",
    label: "Display",
    icon: (
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <rect x="2" y="3" width="12" height="8.5" rx="1.5" />
        <path d="M5.5 14h5M8 11.5V14" />
      </svg>
    ),
  },
  {
    id: "audio",
    label: "Audio & MIDI",
    icon: (
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M3 6.2h2.5L9 3.3v9.4L5.5 9.8H3z" />
        <path d="M11.5 5.8a3.2 3.2 0 0 1 0 4.4M13.2 4a5.6 5.6 0 0 1 0 8" />
      </svg>
    ),
  },
  {
    id: "recording",
    label: "Recording & DAW",
    icon: (
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="8" cy="8" r="5.5" />
        <circle cx="8" cy="8" r="2.2" fill="currentColor" stroke="none" />
      </svg>
    ),
  },
];

interface Props {
  open: boolean;
  onClose: () => void;
  settings: Settings;
  update: (patch: Partial<Settings>) => void;
  /** Names of the connected MIDI inputs. */
  midiInputs: string[];
  onOpenShortcuts: () => void;
}

export function SettingRow({
  title,
  description,
  as: Tag = "div",
  children,
}: {
  title: string;
  description?: string | undefined;
  as?: "div" | "label";
  children: ReactNode;
}) {
  return (
    <Tag className="setting-row">
      <div className="setting-copy">
        <span className="setting-title">{title}</span>
        {description && <span className="setting-desc">{description}</span>}
      </div>
      <div className="setting-control">{children}</div>
    </Tag>
  );
}

export function SettingSwitch({
  title,
  description,
  checked,
  onChange,
}: {
  title: string;
  description?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <SettingRow as="label" title={title} description={description}>
      <input
        type="checkbox"
        role="switch"
        className="switch"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
    </SettingRow>
  );
}

function SettingSlider({
  title,
  description,
  value,
  min = 0,
  max = 1,
  step = 0.01,
  unit,
  onChange,
}: {
  title: string;
  description?: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  onChange: (value: number) => void;
}) {
  const fill = `${((value - min) / (max - min)) * 100}%`;
  const display = unit ? `${value} ${unit}` : `${Math.round(value * 100)}%`;
  return (
    <SettingRow as="label" title={title} description={description}>
      <span className="slider-value">
        <input
          type="range"
          className="slider"
          style={{ "--fill": fill } as CSSProperties}
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
        />
        <output>{display}</output>
      </span>
    </SettingRow>
  );
}

/**
 * Centered tabbed Settings window. Calm, scannable, with inline descriptions
 * and a dedicated Recording & DAW tab instead of a long scrolling drawer.
 */
export function SettingsPanel({ open, onClose, settings, update, midiInputs, onOpenShortcuts }: Props) {
  const [tab, setTab] = useState<TabId>("display");
  const close = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    close.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && !document.querySelector(":popover-open") && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const midiGroups = useMemo<SelectGroup[]>(() => {
    const options = [{ value: "", label: "All inputs" }];
    if (settings.midiInput && !midiInputs.includes(settings.midiInput)) {
      options.push({ value: settings.midiInput, label: `${settings.midiInput} (not connected)` });
    }
    for (const name of midiInputs) options.push({ value: name, label: name });
    return [{ options }];
  }, [midiInputs, settings.midiInput]);

  return (
    <>
      <div className="settings-scrim" data-open={open} aria-hidden="true" onClick={onClose} />
      <div
        id="settings"
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        className="settings-modal"
        data-open={open}
        aria-hidden={!open}
        inert={!open}
      >
        <nav className="settings-sidebar" aria-label="Settings sections">
          <div className="settings-sidebar-head">
            <h2 className="settings-heading">Settings</h2>
          </div>
          <div className="settings-tabs" role="tablist" aria-orientation="vertical">
            {TABS.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={tab === item.id}
                className="settings-tab"
                onClick={() => setTab(item.id)}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            ))}
          </div>
          <div className="settings-sidebar-foot">
            <button type="button" className="settings-shortcuts-btn" onClick={onOpenShortcuts}>
              <span>Shortcuts</span>
              <kbd>?</kbd>
            </button>
            <p className="credits">Pianos by Tom Guder (Felt) and Versilian Studios (Upright & Grand).</p>
          </div>
        </nav>

        <div className="settings-content">
          <div className="settings-content-head">
            <h3 className="settings-tab-title">{TABS.find((t) => t.id === tab)?.label}</h3>
            <button ref={close} type="button" className="icon-button" onClick={onClose} aria-label="Close settings">
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M4 4l8 8M12 4l-8 8" />
              </svg>
            </button>
          </div>

          <div className="settings-scroll" role="tabpanel">
            <div key={tab} className="settings-tab-panel">
              {tab === "display" && (
              <div className="settings-list">
                <SettingRow
                  title="Chord symbols"
                  description="Standard (Cmaj7, Bm7♭5, Dm9) or Jazz / Real Book (CΔ7, Bø7, D-9)."
                >
                  <Segmented
                    label="Chord symbols"
                    value={settings.symbolStyle}
                    options={[["standard", "Standard"], ["jazz", "Jazz"]]}
                    onChange={(symbolStyle) => update({ symbolStyle })}
                  />
                </SettingRow>
                <SettingSwitch
                  title="Chord history"
                  description="Show a quiet tape of your recent chords below the circle."
                  checked={settings.chordHistory}
                  onChange={(chordHistory) => update({ chordHistory })}
                />
                <SettingSwitch
                  title="Hold last chord"
                  description="Keep the chord lit on screen after you lift your hands."
                  checked={settings.holdLastChord}
                  onChange={(holdLastChord) => update({ holdLastChord })}
                />
                <SettingRow
                  title="Key labels"
                  description="Show each played key's interval from the root or its note name."
                >
                  <Segmented
                    label="Key labels"
                    value={settings.keyLabels}
                    options={[["intervals", "Intervals"], ["notes", "Notes"]]}
                    onChange={(keyLabels) => update({ keyLabels })}
                  />
                </SettingRow>
                <SettingRow
                  title="Middle C"
                  description="Logic and Ableton label middle C as C3. Most other apps use C4."
                >
                  <Segmented
                    label="Middle C"
                    value={settings.middleC}
                    options={[["C3", "C3"], ["C4", "C4"]]}
                    onChange={(middleC) => update({ middleC })}
                  />
                </SettingRow>
              </div>
            )}

            {tab === "audio" && (
              <div className="settings-list">
                {(midiInputs.length > 1 || settings.midiInput) && (
                  <SettingRow
                    title="MIDI input"
                    description="Listen to one keyboard so a DAW passing MIDI through doesn't double notes."
                  >
                    <MenuSelect
                      ariaLabel="MIDI input"
                      value={settings.midiInput}
                      groups={midiGroups}
                      compact
                      onChange={(midiInput) => update({ midiInput })}
                    />
                  </SettingRow>
                )}
                <SettingSlider
                  title="Piano volume"
                  description="Output level of the built-in sampled piano."
                  value={settings.volume}
                  onChange={(volume) => update({ volume })}
                />
                <SettingRow
                  title="Beats per bar"
                  description="Time signature accent pattern for the metronome and count-in."
                >
                  <Segmented
                    label="Beats per bar"
                    value={String(settings.beats)}
                    options={[["2", "2"], ["3", "3"], ["4", "4"], ["6", "6"]]}
                    onChange={(beats) => update({ beats: Number(beats) })}
                  />
                </SettingRow>
                <SettingSlider
                  title="Metronome volume"
                  description="Click level during practice and recording count-in."
                  value={settings.clickVolume}
                  onChange={(clickVolume) => update({ clickVolume })}
                />
              </div>
            )}

            {tab === "recording" && (
              <div className="settings-list">
                <AudioSource settings={settings} update={update} active={open && tab === "recording"} />
                <SettingSlider
                  title="Lead-in silence"
                  description="Kept before your first note when a take is saved."
                  value={settings.leadIn}
                  max={5}
                  step={0.5}
                  unit="s"
                  onChange={(leadIn) => update({ leadIn })}
                />
                <SettingSlider
                  title="Tail silence"
                  description="Kept after your last note fades so reverb tails don't cut off."
                  value={settings.tail}
                  max={5}
                  step={0.5}
                  unit="s"
                  onChange={(tail) => update({ tail })}
                />
                <SettingSwitch
                  title="Mediant mark on videos"
                  description="Show the Mediant wordmark above the take title in exported videos."
                  checked={settings.videoMark}
                  onChange={(videoMark) => update({ videoMark })}
                />
              </div>
            )}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
