import { formatSymbol, pitchClass, type Key } from "@mediant/theory";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { auditionChord } from "../audio/piano.ts";
import type { KeyboardGuide } from "../Keyboard.tsx";
import { styleSymbol } from "../logic.ts";
import type { SymbolStyle } from "../settings.ts";
import {
  CHORD_TYPES,
  CIRCLE_OF_FOURTHS,
  keyName,
  loadPracticeConfig,
  matchPrompt,
  nextBatch,
  PROGRESSIONS,
  savePracticeConfig,
  VOICING_MODES,
  type ChordTypeId,
  type KeyHintMode,
  type PracticeConfig,
  type PracticeMode,
  type PracticePrompt,
  type ProgressionId,
  type TimerSeconds,
  type VoicingMode,
} from "./drills.ts";
import {
  clearMemory,
  IDLE_CUTOFF_MS,
  loadMemory,
  recordAttempt,
  type MemoryMap,
} from "./scheduler.ts";

interface Props {
  playedMidi: number[];
  activeKey?: Key | undefined;
  symbolStyle: SymbolStyle;
  hasSound: boolean;
  onGuideChange: (guide: KeyboardGuide | undefined) => void;
}

const MODES: ReadonlyArray<{ id: PracticeMode; label: string }> = [
  { id: "chords", label: "Chords" },
  { id: "progressions", label: "Progressions" },
];

const HINT_MODES: ReadonlyArray<{ id: KeyHintMode; label: string }> = [
  { id: "on", label: "Always" },
  { id: "delay", label: "After pause" },
  { id: "off", label: "Off" },
];

const TIMER_OPTIONS: ReadonlyArray<{ sec: TimerSeconds; label: string }> = [
  { sec: 0, label: "Endless" },
  { sec: 60, label: "1 min" },
  { sec: 120, label: "2 min" },
  { sec: 300, label: "5 min" },
];

const PAUSE_HINT_MS = 2500;

function formatClock(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function PracticeView({ playedMidi, symbolStyle, hasSound, onGuideChange }: Props) {
  const [config, setConfig] = useState<PracticeConfig>(() => loadPracticeConfig());
  const [memory, setMemory] = useState<MemoryMap>(() => loadMemory());
  const [customOpen, setCustomOpen] = useState(false);
  const [queue, setQueue] = useState<PracticePrompt[]>(() => nextBatch(loadPracticeConfig(), loadMemory(), 0));
  const [index, setIndex] = useState(0);
  const [pauseRevealed, setPauseRevealed] = useState(false);
  const [manualGuide, setManualGuide] = useState<boolean | null>(null);
  const [hitFlash, setHitFlash] = useState(false);
  const [inFlow, setInFlow] = useState(false);
  const [playedCount, setPlayedCount] = useState(0);
  const [timedCount, setTimedCount] = useState(0);
  const [totalMs, setTotalMs] = useState(0);
  const [timeLeft, setTimeLeft] = useState<number>(() => loadPracticeConfig().timerSec);
  const [timerStarted, setTimerStarted] = useState(false);
  const [timeUp, setTimeUp] = useState(false);

  const batchRef = useRef(1);
  const retrySeqRef = useRef(1);
  const promptStartRef = useRef(performance.now());
  const matchedIdRef = useRef<string | null>(null);
  const advanceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wrongPcsSeenRef = useRef<Set<number>>(new Set());
  const usedHintRef = useRef(false);
  const memoryRef = useRef(memory);
  memoryRef.current = memory;

  const clearAdvanceTimer = useCallback(() => {
    if (advanceTimerRef.current !== null) {
      clearTimeout(advanceTimerRef.current);
      advanceTimerRef.current = null;
    }
  }, []);

  const resetSession = useCallback(
    (nextConfig: PracticeConfig, mem: MemoryMap = memoryRef.current) => {
      clearAdvanceTimer();
      batchRef.current = 1;
      matchedIdRef.current = null;
      wrongPcsSeenRef.current = new Set();
      usedHintRef.current = false;
      setQueue(nextBatch(nextConfig, mem, 0));
      setIndex(0);
      setPauseRevealed(false);
      setManualGuide(null);
      setHitFlash(false);
      setPlayedCount(0);
      setTimedCount(0);
      setTotalMs(0);
      setTimeLeft(nextConfig.timerSec);
      setTimerStarted(false);
      setTimeUp(false);
      promptStartRef.current = performance.now();
    },
    [clearAdvanceTimer],
  );

  const updateConfig = useCallback(
    (patch: Partial<PracticeConfig>) => {
      setConfig((prev) => {
        const next = { ...prev, ...patch };
        savePracticeConfig(next);
        resetSession(next);
        return next;
      });
    },
    [resetSession],
  );

  useEffect(() => () => clearAdvanceTimer(), [clearAdvanceTimer]);

  const current = !timeUp ? queue[index] : undefined;
  const next = !timeUp ? queue[index + 1] : undefined;

  // Replenish queue seamlessly using adaptive weights for endless flow.
  useEffect(() => {
    if (queue.length - index <= 4) {
      const lastCid = queue.at(-1)?.cardId;
      const more = nextBatch(config, memoryRef.current, batchRef.current++, lastCid);
      setQueue((prev) => [...prev.slice(index), ...more]);
      setIndex(0);
    }
  }, [index, queue, config]);

  // Monkeytype-style flow: playing any note starts the timer (if set) and fades chrome out; moving mouse wakes chrome.
  useEffect(() => {
    if (playedMidi.length > 0 && !customOpen && !timeUp) {
      setInFlow(true);
      if (config.timerSec > 0 && !timerStarted) {
        setTimerStarted(true);
      }
    }
  }, [playedMidi.length, customOpen, timeUp, config.timerSec, timerStarted]);

  useEffect(() => {
    if (!inFlow) return;
    const wake = () => setInFlow(false);
    window.addEventListener("pointermove", wake, { passive: true });
    return () => window.removeEventListener("pointermove", wake);
  }, [inFlow]);

  // Countdown timer when active.
  useEffect(() => {
    if (!timerStarted || config.timerSec === 0 || timeUp || customOpen) return;
    const id = setInterval(() => {
      setTimeLeft((sec) => {
        if (sec <= 1) {
          setTimeUp(true);
          setInFlow(false);
          return 0;
        }
        return sec - 1;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [timerStarted, config.timerSec, timeUp, customOpen]);

  const showGuideNow = useMemo(() => {
    if (manualGuide !== null) return manualGuide;
    if (config.showKeys === "on") return true;
    return pauseRevealed;
  }, [manualGuide, config.showKeys, pauseRevealed]);

  // "After pause" mode reveals the target keys gently if you hesitate for 2.5s.
  useEffect(() => {
    if (!current || config.showKeys !== "delay" || pauseRevealed || manualGuide !== null || customOpen) return;
    const id = setTimeout(() => {
      setPauseRevealed(true);
      usedHintRef.current = true;
    }, PAUSE_HINT_MS);
    return () => clearTimeout(id);
  }, [current, config.showKeys, pauseRevealed, manualGuide, customOpen]);

  const toggleShowKeys = useCallback(() => {
    const nextShow = !showGuideNow;
    setManualGuide(nextShow);
    if (nextShow && config.showKeys !== "on") usedHintRef.current = true;
  }, [showGuideNow, config.showKeys]);

  const match = useMemo(() => (current ? matchPrompt(playedMidi, current) : null), [playedMidi, current]);

  // Track distinct wrong-note slips during the current prompt (e.g. hitting b3 instead of 3 before correcting).
  useEffect(() => {
    if (!current || !match || customOpen || timeUp) return;
    if (match.extraMidi.size > 0) {
      for (const m of match.extraMidi) wrongPcsSeenRef.current.add(pitchClass(m));
    }
  }, [current, match, customOpen, timeUp]);

  useEffect(() => {
    if (!current) {
      onGuideChange(undefined);
      return;
    }
    onGuideChange({
      lh: showGuideNow ? new Set(current.lh) : new Set(),
      rh: showGuideNow ? new Set(current.rh) : new Set(),
      wrong: match?.extraMidi.size ? match.extraMidi : undefined,
    });
  }, [current, showGuideNow, match, onGuideChange]);

  useEffect(() => () => onGuideChange(undefined), [onGuideChange]);

  // Auto-advance when the target chord is landed cleanly, updating adaptive memory.
  useEffect(() => {
    if (!current || !match?.matched || customOpen || timeUp) return;
    if (matchedIdRef.current === current.id) return;
    matchedIdRef.current = current.id;

    const elapsed = Math.max(150, performance.now() - promptStartRef.current);
    const wrongSlips = wrongPcsSeenRef.current.size;
    const usedHint = usedHintRef.current && config.showKeys !== "on";
    const { memory: updatedMem, grade } = recordAttempt(
      memoryRef.current,
      current.cardId,
      elapsed,
      wrongSlips,
      usedHint,
    );
    setMemory(updatedMem);
    setHitFlash(true);

    clearAdvanceTimer();
    advanceTimerRef.current = setTimeout(() => {
      advanceTimerRef.current = null;
      setHitFlash(false);
      setPlayedCount((c) => c + 1);
      if (elapsed <= IDLE_CUTOFF_MS) {
        setTimedCount((c) => c + 1);
        setTotalMs((t) => t + elapsed);
      }
      // If the chord needed a hint or multiple slips in Chords mode, interleave a retry 2 chords ahead.
      if (grade === "again" && config.mode === "chords") {
        const retryPrompt: PracticePrompt = { ...current, id: `retry-${retrySeqRef.current++}` };
        setQueue((prev) => {
          const insertAt = Math.min(prev.length, index + 3);
          return [...prev.slice(0, insertAt), retryPrompt, ...prev.slice(insertAt)];
        });
      }
      setIndex((i) => i + 1);
      setPauseRevealed(false);
      setManualGuide(null);
      wrongPcsSeenRef.current = new Set();
      usedHintRef.current = false;
      promptStartRef.current = performance.now();
    }, 120);
  }, [current, match, customOpen, timeUp, config.showKeys, config.mode, index, clearAdvanceTimer]);

  // Keyboard shortcuts: Shift+H toggles target keys, Esc closes Customise or wakes chrome.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
      if (event.shiftKey && event.key.toLowerCase() === "h" && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        toggleShowKeys();
      } else if (event.key === "Escape") {
        if (customOpen) {
          event.preventDefault();
          setCustomOpen(false);
        } else if (inFlow) {
          setInFlow(false);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [customOpen, inFlow, toggleShowKeys]);

  const toggleKey = (pc: number) => {
    const has = config.keys.includes(pc);
    if (has && config.keys.length === 1) return;
    const nextKeys = has ? config.keys.filter((k) => k !== pc) : [...config.keys, pc];
    updateConfig({ keys: nextKeys });
  };

  const toggleChordType = (id: ChordTypeId) => {
    const has = config.chordTypes.includes(id);
    if (has && config.chordTypes.length === 1) return;
    const nextTypes = has ? config.chordTypes.filter((t) => t !== id) : [...config.chordTypes, id];
    updateConfig({ chordTypes: nextTypes });
  };

  const avgText = timedCount > 0 ? `${(totalMs / timedCount / 1000).toFixed(1)}s avg` : "";
  const hasTwoHands = Boolean(current && current.lh.length > 0 && current.rh.length > 0);
  const trackedCards = Object.keys(memory).length;

  return (
    <main className="practice-stage">
      <section className={`panel practice-panel${inFlow ? " is-flow" : ""}`} aria-label="Practice stage">
        <div className="practice-float-top">
          <div className="practice-mode-tabs" role="tablist" aria-label="Practice mode">
            {MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                role="tab"
                aria-selected={config.mode === m.id}
                className="practice-mode-btn"
                onClick={() => updateConfig({ mode: m.id })}
              >
                {m.label}
              </button>
            ))}
          </div>

          <div className="practice-bar-group">
            <button
              type="button"
              className="button button-subtle"
              aria-expanded={customOpen}
              onClick={() => {
                setInFlow(false);
                setCustomOpen((o) => !o);
              }}
            >
              Customise
            </button>
            <button
              type="button"
              className="button button-subtle"
              disabled={timeUp}
              aria-pressed={showGuideNow}
              title="Toggle target keys on keyboard (Shift+H)"
              onClick={toggleShowKeys}
            >
              {showGuideNow ? "Hide keys" : "Show keys"}
            </button>
            <button
              type="button"
              className="button button-subtle"
              disabled={timeUp || !current || !hasSound}
              title={hasSound ? "Hear target chord" : "Choose a sound in the header"}
              onClick={() => current && auditionChord([...current.lh, ...current.rh])}
            >
              Hear
            </button>
          </div>
        </div>

        {config.timerSec > 0 && !timeUp && (
          <div className="practice-clock" aria-live="off">
            {formatClock(timeLeft)}
          </div>
        )}

        <div className={`practice-center${hitFlash ? " is-hit" : ""}`}>
          {customOpen && (
            <div className="practice-custom-backdrop" onClick={() => setCustomOpen(false)}>
              <div
                className="practice-custom"
                role="dialog"
                aria-label="Customise practice"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="practice-custom-head">
                  <span className="practice-custom-title">Customise</span>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="Close customise"
                    onClick={() => setCustomOpen(false)}
                  >
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M4 4l8 8M12 4l-8 8" />
                    </svg>
                  </button>
                </div>

                <div className="practice-custom-section">
                  <span className="practice-custom-label">Voicing</span>
                  <div className="practice-custom-chips">
                    {VOICING_MODES.map((v) => (
                      <button
                        key={v.id}
                        type="button"
                        className="practice-chip"
                        aria-pressed={config.voicing === v.id}
                        onClick={() => updateConfig({ voicing: v.id as VoicingMode })}
                      >
                        {v.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="practice-custom-section">
                  <div className="practice-custom-row-head">
                    <span className="practice-custom-label">Keys</span>
                    <div className="practice-custom-quick">
                      <button type="button" className="takes-audio-link" onClick={() => updateConfig({ keys: [0, 5, 7] })}>
                        C, F, G
                      </button>
                      <button
                        type="button"
                        className="takes-audio-link"
                        onClick={() => updateConfig({ keys: [...CIRCLE_OF_FOURTHS] })}
                      >
                        All 12
                      </button>
                    </div>
                  </div>
                  <div className="practice-custom-keys">
                    {CIRCLE_OF_FOURTHS.map((pc) => (
                      <button
                        key={pc}
                        type="button"
                        className="practice-chip"
                        aria-pressed={config.keys.includes(pc)}
                        onClick={() => toggleKey(pc)}
                      >
                        {formatSymbol(keyName(pc))}
                      </button>
                    ))}
                  </div>
                </div>

                {config.mode === "progressions" ? (
                  <div className="practice-custom-section">
                    <span className="practice-custom-label">Progression</span>
                    <div className="practice-custom-chips">
                      {PROGRESSIONS.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          className="practice-chip"
                          aria-pressed={config.progression === p.id}
                          onClick={() => updateConfig({ progression: p.id as ProgressionId })}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="practice-custom-section">
                    <span className="practice-custom-label">Chord types</span>
                    <div className="practice-custom-chips">
                      {CHORD_TYPES.map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          className="practice-chip"
                          aria-pressed={config.chordTypes.includes(t.id)}
                          onClick={() => toggleChordType(t.id)}
                        >
                          {t.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="practice-custom-section">
                  <span className="practice-custom-label">Show target keys on keyboard</span>
                  <div className="practice-custom-chips">
                    {HINT_MODES.map((h) => (
                      <button
                        key={h.id}
                        type="button"
                        className="practice-chip"
                        aria-pressed={config.showKeys === h.id}
                        onClick={() => updateConfig({ showKeys: h.id })}
                      >
                        {h.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="practice-custom-section">
                  <span className="practice-custom-label">Timer</span>
                  <div className="practice-custom-chips">
                    {TIMER_OPTIONS.map((t) => (
                      <button
                        key={t.sec}
                        type="button"
                        className="practice-chip"
                        aria-pressed={config.timerSec === t.sec}
                        onClick={() => updateConfig({ timerSec: t.sec })}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="practice-custom-foot">
                  <span>
                    Adaptive scheduling saved locally{trackedCards > 0 ? ` (${trackedCards} chords tracked)` : ""}
                  </span>
                  {trackedCards > 0 && (
                    <button
                      type="button"
                      className="takes-audio-link"
                      onClick={() => {
                        const cleared = clearMemory();
                        setMemory(cleared);
                        resetSession(config, cleared);
                      }}
                    >
                      Reset
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {timeUp ? (
            <div className="practice-done">
              <span className="practice-eyebrow">Time's up</span>
              <p className="practice-done-line">
                {playedCount} {playedCount === 1 ? "chord" : "chords"}
                {avgText ? ` · ${avgText}` : ""}
              </p>
              <div className="practice-done-actions">
                <button type="button" className="button" onClick={() => resetSession(config)}>
                  Go again
                </button>
              </div>
            </div>
          ) : current ? (
            <>
              <div className="practice-prompt">
                <span className="practice-prompt-meta">{formatSymbol(current.meta)}</span>
                <h1 className="practice-prompt-symbol">{styleSymbol(current.symbol, symbolStyle)}</h1>
                <p className="practice-prompt-hint">
                  {showGuideNow ? formatSymbol(current.handHint) : "\u00a0"}
                </p>
              </div>

              {next && (
                <div className="practice-next" aria-label="Up next">
                  <span className="practice-next-label">Next</span>
                  <span className="practice-next-symbol">{styleSymbol(next.symbol, symbolStyle)}</span>
                </div>
              )}
            </>
          ) : null}
        </div>

        <div className="practice-float-bottom">
          <span className="practice-counter">
            {playedCount > 0 ? `${playedCount} played${avgText ? ` · ${avgText}` : ""}` : `${config.keys.length} ${config.keys.length === 1 ? "key" : "keys"}`}
          </span>
          <div className="practice-legend">
            {hasTwoHands && (
              <>
                <span className="practice-legend-item">
                  <span className="practice-dot is-lh" aria-hidden="true" />
                  Left hand
                </span>
                <span className="practice-legend-item">
                  <span className="practice-dot is-rh" aria-hidden="true" />
                  Right hand
                </span>
              </>
            )}
          </div>
          <span className="practice-foot-hint">Play to start · Shift+H to toggle keys</span>
        </div>
      </section>
    </main>
  );
}
