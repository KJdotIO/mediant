import { formatSymbol, identify, type IdentifyOptions } from "@mediant/theory";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { auditionChord } from "./audio/piano.ts";
import {
  CATEGORIES,
  diatonicQualitiesForRoot,
  keyChords,
  parseChordQuery,
  QUALITIES,
  rootsForKey,
  voicingsOf,
  type ChordCategory,
  type KeyChord,
  type KeyChordStyle,
} from "./chords.ts";
import { styleSymbol } from "./logic.ts";
import type { SymbolStyle } from "./settings.ts";

export interface LookupSelection {
  notes: number[];
  rootPc: number;
  /** ASCII chord symbol, e.g. "Cmaj7" or "Cmaj7/G". */
  symbol: string;
  /** Optional subtitle shown under the hero symbol, e.g. "Drop 2" or "Rootless". */
  voicingLabel?: string;
}

interface Props {
  symbolStyle: SymbolStyle;
  identifyOptions: IdentifyOptions;
  hasSound: boolean;
  onSelect: (selection: LookupSelection) => void;
  onClose: () => void;
}

type LookupMode = "key" | "all";

/**
 * Right-hand Chord Lookup panel sitting in the exact footprint of the Inspector.
 * Drives the live Circle of Fifths, 88-key keyboard, and built-in piano directly.
 */
export function ChordLookup({ symbolStyle, identifyOptions, hasSound, onSelect, onClose }: Props) {
  const activeKey = identifyOptions.key;
  const keySignature = activeKey ? `${activeKey.tonic}:${activeKey.mode}` : "";

  const [mode, setMode] = useState<LookupMode>(activeKey ? "key" : "all");
  const [keyStyle, setKeyStyle] = useState<KeyChordStyle>("sevenths");
  const [rootPc, setRootPc] = useState(0);
  const [customRootName, setCustomRootName] = useState<string | null>(null);
  const [category, setCategory] = useState<ChordCategory>("Sevenths");
  const [qualityId, setQualityId] = useState("maj7");
  const [voicingIdx, setVoicingIdx] = useState(0);
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const prevKeySigRef = useRef<string | null>(null);

  const roots = useMemo(() => rootsForKey(activeKey), [activeKey]);
  const palette = useMemo(() => (activeKey ? keyChords(activeKey, keyStyle) : null), [activeKey, keyStyle]);
  const diatonicQualities = useMemo(
    () => (activeKey ? diatonicQualitiesForRoot(activeKey, rootPc) : new Set<string>()),
    [activeKey, rootPc],
  );

  // When the user picks a key (or changes key), default into the key palette on the tonic chord.
  useEffect(() => {
    if (prevKeySigRef.current === keySignature) return;
    prevKeySigRef.current = keySignature;
    if (!activeKey) {
      setMode("all");
      setCustomRootName(null);
      return;
    }
    const { diatonic } = keyChords(activeKey, keyStyle);
    const tonic = diatonic[0]!;
    const tonicQuality = QUALITIES.find((q) => q.id === tonic.qualityId) ?? QUALITIES[0]!;
    setMode("key");
    setRootPc(tonic.rootPc);
    setCustomRootName(tonic.rootName);
    setCategory(tonicQuality.category);
    setQualityId(tonicQuality.id);
    setVoicingIdx(0);
  }, [activeKey, keySignature, keyStyle]);

  const effectiveMode: LookupMode = activeKey ? mode : "all";
  const quality = useMemo(() => QUALITIES.find((q) => q.id === qualityId) ?? QUALITIES[0]!, [qualityId]);
  const rootName = customRootName ?? roots[rootPc]!.name;
  const voicings = useMemo(() => voicingsOf(rootPc, quality), [rootPc, quality]);
  const safeIdx = Math.min(voicingIdx, voicings.length - 1);
  const activeVoicing = voicings[safeIdx]!;

  const reading = useMemo(() => identify(activeVoicing.notes, identifyOptions), [activeVoicing.notes, identifyOptions]);
  const chordNotes = reading?.notes ?? [];
  const bassNote = chordNotes[0]?.name.replace(/-?\d+$/, "");
  const bassPc = activeVoicing.notes[0]! % 12;
  const baseSymbol = `${rootName}${quality.suffix}`;
  const displaySymbol =
    activeVoicing.id === "root" || activeVoicing.id === "rootless" || bassPc === rootPc || !bassNote
      ? baseSymbol
      : `${baseSymbol}/${bassNote}`;

  // Push selected voicing straight onto the live Circle & Keyboard.
  useEffect(() => {
    onSelect({
      notes: activeVoicing.notes,
      rootPc,
      symbol: displaySymbol,
      ...(activeVoicing.id !== "root" ? { voicingLabel: activeVoicing.label } : {}),
    });
  }, [activeVoicing, rootPc, displaySymbol, onSelect]);

  useEffect(() => {
    searchRef.current?.focus({ preventScroll: true });
  }, []);

  // Left / Right arrow keys step through inversions when not typing in search.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }
      if (document.activeElement === searchRef.current) return;
      if (event.key === "ArrowRight") {
        event.preventDefault();
        const next = (safeIdx + 1) % voicings.length;
        setVoicingIdx(next);
        auditionChord(voicings[next]!.notes);
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        const next = (safeIdx - 1 + voicings.length) % voicings.length;
        setVoicingIdx(next);
        auditionChord(voicings[next]!.notes);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [safeIdx, voicings, onClose]);

  const pickRoot = (pc: number) => {
    setRootPc(pc);
    setCustomRootName(null);
    const next = voicingsOf(pc, quality);
    auditionChord(next[Math.min(safeIdx, next.length - 1)]!.notes);
  };

  const pickQuality = (id: string) => {
    const q = QUALITIES.find((item) => item.id === id);
    if (!q) return;
    setQualityId(id);
    setVoicingIdx(0);
    auditionChord(voicingsOf(rootPc, q)[0]!.notes);
  };

  const pickKeyChord = (chord: KeyChord) => {
    const q = QUALITIES.find((item) => item.id === chord.qualityId);
    if (!q) return;
    setRootPc(chord.rootPc);
    setCustomRootName(chord.rootName);
    setCategory(q.category);
    setQualityId(q.id);
    setVoicingIdx(0);
    auditionChord(voicingsOf(chord.rootPc, q)[0]!.notes);
  };

  const pickVoicing = (idx: number) => {
    setVoicingIdx(idx);
    auditionChord(voicings[idx]!.notes);
  };

  const onSearchChange = (value: string) => {
    setQuery(value);
    const parsed = parseChordQuery(value);
    if (!parsed) return;
    setMode("all");
    setRootPc(parsed.rootPc);
    setCustomRootName(null);
    setCategory(parsed.quality.category);
    setQualityId(parsed.quality.id);
    setVoicingIdx(0);
  };

  const categoryQualities = useMemo(() => QUALITIES.filter((q) => q.category === category), [category]);
  const keyLabel = activeKey ? `${formatSymbol(activeKey.tonic)} ${activeKey.mode === "major" ? "maj" : "min"}` : "";

  const formatKeyChordSymbol = (chord: KeyChord) => {
    const q = QUALITIES.find((item) => item.id === chord.qualityId);
    return styleSymbol(`${chord.rootName}${q?.suffix ?? ""}`, symbolStyle);
  };

  return (
    <section className="panel lookup" aria-label="Chord lookup">
      <div className="lookup-head">
        <input
          ref={searchRef}
          type="search"
          className="lookup-search"
          value={query}
          placeholder="Search chord (Fm11, Bø7, D minor…)"
          aria-label="Search chord"
          onChange={(e) => onSearchChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.currentTarget.blur();
              auditionChord(activeVoicing.notes);
            }
          }}
        />
        <button type="button" className="icon-button" onClick={onClose} aria-label="Close chord lookup">
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M4 4l8 8M12 4l-8 8" />
          </svg>
        </button>
      </div>

      <div className="lookup-body">
        {activeKey && (
          <div
            className="lookup-mode"
            role="tablist"
            aria-label="Chord lookup scope"
            style={{ "--count": 2, "--index": effectiveMode === "key" ? 0 : 1 } as CSSProperties}
          >
            <span className="lookup-cats-thumb" aria-hidden="true" />
            <button
              type="button"
              role="tab"
              aria-selected={effectiveMode === "key"}
              className="lookup-cat-btn"
              onClick={() => setMode("key")}
            >
              In {keyLabel}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={effectiveMode === "all"}
              className="lookup-cat-btn"
              onClick={() => setMode("all")}
            >
              All chords
            </button>
          </div>
        )}

        {effectiveMode === "key" && palette ? (
          <div key={`key:${keySignature}:${keyStyle}`} className="lookup-key-view">
            <div className="lookup-section-head">
              <span className="lookup-section-label">Diatonic</span>
              <div className="lookup-style-toggle" role="group" aria-label="Chord complexity">
                <button
                  type="button"
                  className="lookup-style-btn"
                  aria-pressed={keyStyle === "triads"}
                  onClick={() => setKeyStyle("triads")}
                >
                  Triads
                </button>
                <button
                  type="button"
                  className="lookup-style-btn"
                  aria-pressed={keyStyle === "sevenths"}
                  onClick={() => setKeyStyle("sevenths")}
                >
                  7ths
                </button>
              </div>
            </div>

            <div className="lookup-key-grid" role="group" aria-label={`Diatonic chords in ${keyLabel}`}>
              {palette.diatonic.map((chord) => {
                const selected = chord.rootPc === rootPc && chord.qualityId === quality.id;
                return (
                  <button
                    key={`${chord.roman}-${chord.rootPc}`}
                    type="button"
                    className="lookup-key-btn"
                    aria-pressed={selected}
                    onClick={() => pickKeyChord(chord)}
                  >
                    <span className="lookup-key-roman">{chord.roman}</span>
                    <span className="lookup-key-symbol">{formatKeyChordSymbol(chord)}</span>
                  </button>
                );
              })}
            </div>

            <div className="lookup-section-head">
              <span className="lookup-section-label">Borrowed &amp; secondary</span>
            </div>

            <div className="lookup-borrowed-grid" role="group" aria-label={`Borrowed and secondary chords in ${keyLabel}`}>
              {palette.borrowed.map((chord) => {
                const selected = chord.rootPc === rootPc && chord.qualityId === quality.id;
                return (
                  <button
                    key={`${chord.roman}-${chord.rootPc}`}
                    type="button"
                    className="lookup-borrowed-btn"
                    aria-pressed={selected}
                    onClick={() => pickKeyChord(chord)}
                  >
                    <span className="lookup-key-roman">{chord.roman}</span>
                    <span className="lookup-key-symbol">{formatKeyChordSymbol(chord)}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <>
            <div className="lookup-roots" role="group" aria-label="Root note">
              {roots.map((r) => (
                <button
                  key={r.pc}
                  type="button"
                  className={`lookup-root-btn${activeKey && !r.inKey ? " is-out-of-key" : ""}`}
                  aria-pressed={r.pc === rootPc}
                  title={activeKey && !r.inKey ? `${formatSymbol(r.name)} (outside ${keyLabel})` : formatSymbol(r.name)}
                  onClick={() => pickRoot(r.pc)}
                >
                  {formatSymbol(r.name)}
                </button>
              ))}
            </div>

            <div
              className="lookup-cats"
              role="tablist"
              aria-label="Chord category"
              style={{ "--count": CATEGORIES.length, "--index": CATEGORIES.indexOf(category) } as CSSProperties}
            >
              <span className="lookup-cats-thumb" aria-hidden="true" />
              {CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  role="tab"
                  aria-selected={cat === category}
                  className="lookup-cat-btn"
                  onClick={() => {
                    setCategory(cat);
                    const first = QUALITIES.find((q) => q.category === cat);
                    if (first && quality.category !== cat) pickQuality(first.id);
                  }}
                >
                  {cat}
                </button>
              ))}
            </div>

            <div key={category} className="lookup-qualities" role="group" aria-label="Chord quality">
              {categoryQualities.map((q) => {
                const inKey = activeKey ? diatonicQualities.has(q.id) : false;
                return (
                  <button
                    key={q.id}
                    type="button"
                    className={`lookup-quality-btn${inKey ? " is-in-key" : ""}`}
                    aria-pressed={q.id === quality.id}
                    title={inKey ? `${q.name} (diatonic in ${keyLabel})` : q.name}
                    onClick={() => pickQuality(q.id)}
                  >
                    {styleSymbol(`${rootName}${q.suffix}`, symbolStyle)}
                  </button>
                );
              })}
            </div>
          </>
        )}

        <div className="lookup-voicings">
          <div className="lookup-voicing-head">
            <span className="lookup-voicing-name">{quality.name}</span>
            <button
              type="button"
              className="button button-subtle"
              disabled={!hasSound}
              title={hasSound ? "Play this voicing" : "Choose a piano sound in the header to hear chords"}
              onClick={() => auditionChord(activeVoicing.notes)}
            >
              Hear
            </button>
          </div>
          <div className="lookup-inv-grid" role="group" aria-label="Inversions and voicings">
            {voicings.map((v, i) => (
              <button
                key={v.id}
                type="button"
                className="lookup-inv-btn"
                aria-pressed={i === safeIdx}
                onClick={() => pickVoicing(i)}
              >
                {v.label}
              </button>
            ))}
          </div>
        </div>

        <div className="lookup-spelling">
          {chordNotes.map((n) => (
            <div key={n.midi} className={`tone${n.pitchClass === rootPc ? " is-root" : ""}`}>
              <span className="tone-name">{formatSymbol(n.name.replace(/-?\d+$/, ""))}</span>
              <span className="tone-degree">{n.degree ? formatSymbol(n.degree) : "\u00a0"}</span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
