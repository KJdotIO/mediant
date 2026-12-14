import { formatSymbol, identify, scaleNotes, type IdentifyOptions, type NoteReading, type Reading } from "@mediant/theory";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { flushSync } from "react-dom";
import { trackEvent } from "./analytics.ts";
import { useAudioBlocked } from "./audio/context.ts";
import { SOUNDS, usePiano, type SoundId, type SoundState } from "./audio/piano.ts";
import { Circle } from "./Circle.tsx";
import { ChordLookup, type LookupSelection } from "./ChordLookup.tsx";
import { Keyboard, type KeyboardGuide } from "./Keyboard.tsx";
import { PracticeView } from "./practice/PracticeView.tsx";
import {
  HISTORY_SETTLE_MS,
  HOLD_GRACE_MS,
  heldReading,
  noteGroups,
  octaveOf,
  pushHistory,
  readingTitle,
  RELEASE_WINDOW,
  releaseReading,
  styleSymbol,
  type HistoryEntry,
  type Sample,
} from "./logic.ts";
import { MenuSelect, type SelectGroup } from "./MenuSelect.tsx";
import { NoteTracker, useComputerKeys, useMidi, type MidiStatus } from "./notes.ts";
import { KEY_OPTIONS, parseKey, useSettings } from "./settings.ts";
import { Recorder } from "./recording/Recorder.tsx";
import { SettingsPanel } from "./SettingsPanel.tsx";
import { ShortcutsModal } from "./ShortcutsModal.tsx";
import { GrandStaff } from "./Staff.tsx";
import { Tempo } from "./Tempo.tsx";
import { useWakeLock } from "./wakeLock.ts";

const tracker = new NoteTracker();
const EMPTY: NoteReading[] = [];
const NO_NOTES: number[] = [];
const NO_INPUTS: string[] = [];
if (import.meta.env.DEV) Object.assign(window, { mediantTracker: tracker });

const KEY_GROUPS: readonly SelectGroup[] = [
  { options: [{ value: "", label: "None" }] },
  {
    label: "Major",
    options: KEY_OPTIONS.major.map((value) => ({ value, label: formatSymbol(value) })),
  },
  {
    label: "Minor",
    options: KEY_OPTIONS.minor.map((value) => ({ value, label: formatSymbol(value) })),
  },
];

const SOUND_GROUPS: readonly SelectGroup[] = [
  {
    options: [{ value: "", label: "Off" }, ...SOUNDS.map(([value, label]) => ({ value, label }))],
  },
];

function statusText(status: MidiStatus, chosen: string): { text: string; on: boolean } {
  switch (status.state) {
    case "connecting":
      return { text: "Looking for MIDI keyboards", on: false };
    case "unsupported":
      return { text: "This browser can't read MIDI. Use Chrome, Edge or Firefox.", on: false };
    case "blocked":
      return { text: "MIDI access is blocked. Allow it in the site settings.", on: false };
    case "ready": {
      const count = status.inputs.length;
      if (chosen) return status.inputs.includes(chosen) ? { text: chosen, on: true } : { text: `${chosen} isn't connected`, on: false };
      if (!count) return { text: "No MIDI keyboard connected", on: false };
      const text = status.active ?? (count === 1 ? status.inputs[0]! : `${count} MIDI inputs ready`);
      return { text, on: true };
    }
  }
}

function soundText(sound: SoundId | "", state: SoundState, blocked: boolean): string | undefined {
  const name = SOUNDS.find(([id]) => id === sound)?.[1];
  if (!name) return undefined;
  if (state.state === "loading") return `Loading ${name}, ${Math.round(state.progress * 100)}%`;
  if (state.state === "error") return `${name} didn't load. Check your connection and choose it again.`;
  if (blocked) return "Click or press any key to turn on sound";
  return undefined;
}

const symbolScale = (text: string) => (text.length <= 4 ? 1 : text.length <= 7 ? 0.74 : text.length <= 10 ? 0.56 : 0.44);

export function App() {
  const { notes, harmony, held: heldKeys, pedal, clears } = useSyncExternalStore(tracker.subscribe, tracker.getSnapshot);
  const [settings, update] = useSettings();
  const midi = useMidi(tracker, settings.midiInput);
  const octave = useComputerKeys(tracker);
  useWakeLock(tracker);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [lookupOpen, setLookupOpen] = useState(false);
  const [lookup, setLookup] = useState<LookupSelection | null>(null);
  const [focus, setFocus] = useState(false);
  const [tab, setTab] = useState<"play" | "practice">("play");
  const [practiceGuide, setPracticeGuide] = useState<KeyboardGuide | undefined>(undefined);
  const runViewTransition = useCallback((updateFn: () => void) => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const startVT = (document as Document & { startViewTransition?: (cb: () => void) => void }).startViewTransition;
    if (!reduce && typeof startVT === "function") {
      startVT.call(document, () => flushSync(updateFn));
    } else {
      updateFn();
    }
  }, []);
  const switchTab = useCallback(
    (next: "play" | "practice") => {
      if (next === tab) return;
      trackEvent("tab_switch", { tab: next });
      setTab(next);
      if (next === "practice") {
        setFocus(false);
      } else {
        setPracticeGuide(undefined);
      }
    },
    [tab],
  );
  const toggleFocus = useCallback(
    (next: boolean | ((current: boolean) => boolean)) => runViewTransition(() => setFocus(next)),
    [runViewTransition],
  );
  const midiTrackedRef = useRef(false);
  useEffect(() => {
    if (midi.state === "ready" && midi.inputs.length > 0 && !midiTrackedRef.current) {
      midiTrackedRef.current = true;
      trackEvent("midi_connected");
    }
  }, [midi]);

  const toggleLookup = useCallback(
    (next?: boolean) =>
      runViewTransition(() => {
        setLookupOpen((open) => {
          const target = next ?? !open;
          if (!target) setLookup(null);
          else trackEvent("chord_lookup_open");
          return target;
        });
      }),
    [runViewTransition],
  );
  const settingsButton = useRef<HTMLButtonElement>(null);
  const closeSettings = useCallback(() => {
    setSettingsOpen(false);
    settingsButton.current?.focus({ preventScroll: true });
  }, []);
  const sound = usePiano(tracker, settings.sound, settings.volume);
  const blocked = useAudioBlocked(settings.sound !== "");
  const soundMessage = soundText(settings.sound, sound, blocked);
  const key = parseKey(settings.key);
  const options = useMemo<IdentifyOptions>(() => (key ? { key } : {}), [key?.tonic, key?.mode]);
  const keyNotes = useMemo(() => (options.key ? scaleNotes(options.key) : []), [options]);

  // Shift+F toggles Focus mode (never bare F, which plays F4 on the computer keyboard). Esc exits Focus mode.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLElement && event.target.closest("input:not([type=checkbox]):not([type=range]), select, textarea")) return;
      if (event.key === "?" && !event.metaKey && !event.ctrlKey && !event.altKey && !event.repeat) {
        if (settingsOpen) return;
        event.preventDefault();
        setShortcutsOpen((o) => !o);
        return;
      }
      if (event.key === "/" && !event.metaKey && !event.ctrlKey && !event.altKey && !event.repeat) {
        if (settingsOpen || shortcutsOpen) return;
        event.preventDefault();
        if (focus) toggleFocus(false);
        toggleLookup();
        return;
      }
      if (event.key === "Escape" && focus && !settingsOpen && !shortcutsOpen && !document.querySelector(":popover-open")) {
        event.preventDefault();
        toggleFocus(false);
        return;
      }
      if (event.shiftKey && event.key.toLowerCase() === "f" && !event.metaKey && !event.ctrlKey && !event.altKey && !event.repeat) {
        if (settingsOpen || shortcutsOpen) return;
        event.preventDefault();
        toggleFocus((f) => !f);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [focus, settingsOpen, shortcutsOpen, toggleFocus, toggleLookup]);

  // Hand control straight back to the user's hands the moment they touch a key.
  useEffect(() => {
    if (harmony.length > 0 && lookup) setLookup(null);
  }, [harmony.length, lookup]);

  const live = useMemo(() => identify(harmony, options), [harmony, options]);
  // The chord to hold is worked out in the same render as the release. Waiting for an effect
  // would show one frame of nothing, then the chord again, which reads as a flash.
  const [track, setTrack] = useState<{ live: Reading | null; clears: number; history: Sample[]; held: number[] }>(() => ({
    live: null,
    clears,
    history: [],
    held: NO_NOTES,
  }));
  if (track.live !== live || track.clears !== clears) {
    const at = performance.now();
    if (track.clears !== clears) setTrack({ live, clears, history: live ? [{ at, reading: live }] : [], held: NO_NOTES });
    else if (live) setTrack({ ...track, live, history: [...track.history, { at, reading: live }].slice(-32) });
    else {
      const held = track.history.length ? (heldReading(track.history, at)?.notes.map((n) => n.midi) ?? NO_NOTES) : track.held;
      setTrack({ live, clears, history: [], held });
    }
  }
  const heldNotes = track.held;
  const shownLive = live && releaseReading(track.history, live, performance.now());
  const [, recheck] = useState(0);
  useEffect(() => {
    if (shownLive === live) return;
    const id = setTimeout(() => recheck((n) => n + 1), RELEASE_WINDOW + 10);
    return () => clearTimeout(id);
  }, [shownLive, live]);
  const [settled, setSettled] = useState(true);
  useEffect(() => {
    if (live) {
      setSettled(false);
      return;
    }
    const id = setTimeout(() => setSettled(true), HOLD_GRACE_MS);
    return () => clearTimeout(id);
  }, [live]);
  const held = useMemo(() => identify(heldNotes, options), [heldNotes, options]);

  // Chord history tape: records each chord that holds past HISTORY_SETTLE_MS.
  const [tape, setTape] = useState<HistoryEntry[]>([]);
  const nextTapeId = useRef(1);
  useEffect(() => {
    if (!settings.chordHistory || live?.kind !== "chord") return;
    const chordSymbol = live.symbol;
    const chordRoman = live.roman;
    const id = setTimeout(() => {
      setTape((prev) => pushHistory(prev, chordSymbol, chordRoman, nextTapeId.current++));
    }, HISTORY_SETTLE_MS);
    return () => clearTimeout(id);
  }, [settings.chordHistory, live]);
  useEffect(() => setTape([]), [clears]);

  const activeLookup = lookupOpen && lookup && harmony.length === 0 ? lookup : null;
  const lookupReading = useMemo(
    () => (activeLookup ? identify(activeLookup.notes, options) : null),
    [activeLookup, options],
  );

  const reading = lookupReading ?? shownLive ?? (!settled || settings.holdLastChord ? held : null);
  const dim = !activeLookup && !live && settled && reading !== null;
  // The keys, circle, staff and Notes panel follow your hands. Only the chord name bridges the
  // short gap between chords, unless Hold last chord keeps everything.
  const shape = lookupReading ?? live ?? (settings.holdLastChord ? reading : null);
  const pressed = useMemo(() => (live ? new Set(heldKeys) : undefined), [live, heldKeys]);
  const ringing = useMemo(
    () => (live && notes.length > harmony.length ? new Set(notes.filter((n) => !harmony.includes(n))) : undefined),
    [live, notes, harmony],
  );
  const readingNotes = shape?.notes ?? EMPTY;
  const rootPc = activeLookup ? activeLookup.rootPc : shape?.kind === "chord" ? readingNotes.find((n) => n.degree === "1")?.pitchClass : undefined;
  const heading = activeLookup ? styleSymbol(activeLookup.symbol, settings.symbolStyle) : readingTitle(reading, settings.symbolStyle);
  const roman = activeLookup
    ? (activeLookup.voicingLabel ?? "")
    : reading?.kind === "chord" && reading.roman
      ? formatSymbol(reading.roman)
      : "";
  const status = statusText(midi, settings.midiInput);
  const alternatives =
    !activeLookup && shape?.kind === "chord" ? shape.alternatives.map((a) => styleSymbol(a.symbol, settings.symbolStyle)) : [];
  const groups = noteGroups(readingNotes);

  const [announcement, setAnnouncement] = useState("");
  useEffect(() => {
    const id = setTimeout(() => setAnnouncement(heading), 500);
    return () => clearTimeout(id);
  }, [heading]);

  return (
    <div className="shell">
      <div className="app" data-focus={focus}>
        <header className="bar">
          <div className="bar-brand">
            <span className="wordmark">Mediant</span>
            <nav
              className="app-tabs"
              role="tablist"
              aria-label="Workspace"
              style={{ "--index": tab === "play" ? 0 : 1 } as CSSProperties}
            >
              <span className="app-tabs-thumb" aria-hidden="true" />
              <button
                type="button"
                role="tab"
                aria-selected={tab === "play"}
                className="app-tab"
                onClick={() => switchTab("play")}
              >
                Play
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "practice"}
                className="app-tab"
                onClick={() => switchTab("practice")}
              >
                Practice
              </button>
            </nav>
          </div>
          <div className="controls">
            <MenuSelect
              label="Key"
              ariaLabel="Key"
              value={settings.key}
              groups={KEY_GROUPS}
              columns
              onChange={(value) => update({ key: value })}
            />
            <MenuSelect
              label="Sound"
              ariaLabel="Sound"
              value={settings.sound}
              groups={SOUND_GROUPS}
              onChange={(value) => update({ sound: value as SoundId | "" })}
            />
            <Tempo
              bpm={settings.bpm}
              beats={settings.beats}
              volume={settings.clickVolume}
              onBpm={(bpm) => update({ bpm })}
            />
            {tab === "play" && (
              <>
                <button
                  type="button"
                  className="button chords-button"
                  aria-expanded={lookupOpen}
                  title="Chord lookup (/)"
                  onClick={() => toggleLookup()}
                >
                  Chords
                </button>
                <button
                  type="button"
                  className="button focus-button"
                  aria-label="Focus mode"
                  title="Focus mode (Shift+F)"
                  onClick={() => toggleFocus(true)}
                >
                  <svg viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M2.5 6V3.5a1 1 0 0 1 1-1H6M10 2.5h2.5a1 1 0 0 1 1 1V6M13.5 10v2.5a1 1 0 0 1-1 1H10M6 13.5H3.5a1 1 0 0 1-1-1V10" />
                  </svg>
                </button>
              </>
            )}
            <button
              type="button"
              ref={settingsButton}
              className="button settings-button"
              aria-expanded={settingsOpen}
              aria-controls="settings"
              onClick={() => setSettingsOpen((open) => !open)}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M2 4.5h7M12 4.5h2M2 11.5h2M7 11.5h7" />
                <circle cx="10.5" cy="4.5" r="1.5" />
                <circle cx="5.5" cy="11.5" r="1.5" />
              </svg>
              <span className="settings-text">Settings</span>
            </button>
          </div>
        </header>

        {tab === "practice" ? (
          <PracticeView
            playedMidi={harmony}
            activeKey={key}
            symbolStyle={settings.symbolStyle}
            hasSound={settings.sound !== ""}
            onGuideChange={setPracticeGuide}
          />
        ) : (
        <main className="stage">
          <section className="panel hero" aria-label="Circle of fifths">
            {focus && (
              <button
                type="button"
                className="focus-exit"
                onClick={() => toggleFocus(false)}
                aria-label="Exit focus mode"
              >
                <span>Exit focus</span>
                <kbd>Esc</kbd>
              </button>
            )}
            <Circle notes={readingNotes} rootPc={rootPc} keyNotes={keyNotes} dim={dim} />
            <div className={`readout${dim ? " is-dim" : ""}`}>
              <span className="readout-roman">{roman || "\u00a0"}</span>
              {heading ? (
                <h1 className="symbol" style={{ fontSize: `${symbolScale(heading)}em` }}>
                  {heading}
                </h1>
              ) : (
                <p className="placeholder">Play something</p>
              )}
              <p className="readout-alt">{alternatives.length ? `or ${alternatives.join(" · ")}` : "\u00a0"}</p>
            </div>
            {settings.chordHistory && (
              <div className="history-tape" aria-label="Recent chords">
                {tape.length > 0 && (
                  <>
                    <ol className="history-list">
                      {tape.map((entry, i) => {
                        const isLatest = i === tape.length - 1;
                        return (
                          <Fragment key={entry.id}>
                            {i > 0 && (
                              <li className="history-sep" aria-hidden="true">
                                ›
                              </li>
                            )}
                            <li className={`history-item${isLatest ? " is-latest" : ""}`}>
                              {styleSymbol(entry.symbol, settings.symbolStyle)}
                            </li>
                          </Fragment>
                        );
                      })}
                    </ol>
                    <button
                      type="button"
                      className="history-clear"
                      aria-label="Clear chord history"
                      title="Clear history"
                      onClick={() => setTape([])}
                    >
                      <svg viewBox="0 0 14 14" aria-hidden="true">
                        <path d="M4 4l6 6M10 4l-6 6" />
                      </svg>
                    </button>
                  </>
                )}
              </div>
            )}
            <p className="sr-only" aria-live="polite">
              {announcement}
            </p>
          </section>

          {lookupOpen ? (
            <ChordLookup
              symbolStyle={settings.symbolStyle}
              identifyOptions={options}
              hasSound={settings.sound !== ""}
              onSelect={setLookup}
              onClose={() => toggleLookup(false)}
            />
          ) : (
            <section className={`panel inspector${dim ? " is-dim" : ""}`} aria-label="Chord notes and staff">
              <div className="inspector-notes">
                <div className="tones">
                  {groups.length ? (
                    groups.map((g) => (
                      <div key={g.id} className={`tone${g.pitchClass === rootPc ? " is-root" : ""}`}>
                        <span className="tone-name">
                          {formatSymbol(g.name)}
                          {g.count > 1 && <span className="tone-count">×{g.count}</span>}
                        </span>
                        <span className="tone-degree">{g.degree ? formatSymbol(g.degree) : "\u00a0"}</span>
                      </div>
                    ))
                  ) : (
                    <p className="empty">No notes held</p>
                  )}
                </div>
              </div>
              <div className="inspector-staff">
                <GrandStaff notes={readingNotes} rootPc={rootPc} dim={false} />
              </div>
            </section>
          )}
        </main>
        )}

        <footer className="deck panel">
          <Recorder
            tracker={tracker}
            settings={settings}
            statusSlot={
              <>
                <span className={`status${status.on ? " is-on" : ""}`}>
                  <span className="dot" aria-hidden="true" />
                  <span className="status-text">{status.text}</span>
                </span>
                <span className={`pedal${pedal ? " is-on" : ""}`}>
                  <span className="dot" aria-hidden="true" />
                  <span className="label">Sustain</span>
                </span>
                {soundMessage ? (
                  <span className="hint is-notice">{soundMessage}</span>
                ) : (
                  !status.on && (
                    <span className="hint">
                      Keys A–K play from C{octaveOf(octave, settings.middleC)} · Z/X shift octave
                    </span>
                  )
                )}
              </>
            }
            trailingSlot={
              <button type="button" className="button" onClick={() => tracker.clear()} title="Clear notes (Esc)">
                Clear
              </button>
            }
          />
          <Keyboard
            notes={readingNotes}
            pressed={pressed}
            ringing={ringing}
            rootPc={rootPc}
            labels={settings.keyLabels}
            middleC={settings.middleC}
            dim={tab === "practice" ? false : dim}
            guide={tab === "practice" ? practiceGuide : undefined}
          />
        </footer>
      </div>
      <SettingsPanel
        open={settingsOpen}
        onClose={closeSettings}
        settings={settings}
        update={update}
        midiInputs={midi.state === "ready" ? midi.inputs : NO_INPUTS}
        onOpenShortcuts={() => {
          setSettingsOpen(false);
          setShortcutsOpen(true);
        }}
      />
      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
    </div>
  );
}
