import { pitchClass, scaleNotes, type Key } from "@mediant/theory";
import { cardId, chordWeight, sampleWeighted, type MemoryMap } from "./scheduler.ts";

export type PracticeMode = "chords" | "progressions";
export type VoicingMode = "close" | "bass" | "spread" | "shell";
export type ChordTypeId = "maj" | "min" | "add9" | "madd9" | "maj7" | "m7" | "7" | "maj9" | "m9";
export type ProgressionId = "pop" | "cadence" | "ii-V-I";
export type KeyHintMode = "on" | "delay" | "off";
export type TimerSeconds = 0 | 60 | 120 | 300;

export interface PracticeConfig {
  mode: PracticeMode;
  /** Which hand layout Show keys teaches: Close (RH), Bass + chord, Spread (1+5), or Shell (1+7). */
  voicing: VoicingMode;
  /** Selected key pitch classes (0-11). Always at least one. */
  keys: number[];
  /** Selected chord types for Chords mode. */
  chordTypes: ChordTypeId[];
  /** Selected progression for Progressions mode. */
  progression: ProgressionId;
  /** Plain-English key guide setting: always on, show after a 2.5s pause, or off. */
  showKeys: KeyHintMode;
  /** Optional countdown timer in seconds (0 = endless). */
  timerSec: TimerSeconds;
}

export const VOICING_MODES: ReadonlyArray<{ id: VoicingMode; label: string }> = [
  { id: "close", label: "Close" },
  { id: "bass", label: "Bass + chord" },
  { id: "spread", label: "Spread" },
  { id: "shell", label: "Shell" },
];

export const DEFAULT_CONFIG: PracticeConfig = {
  mode: "chords",
  voicing: "spread",
  keys: [0, 5, 7], // C, F, G
  chordTypes: ["maj", "min"],
  progression: "pop",
  showKeys: "delay",
  timerSec: 0,
};

export const CHORD_TYPES: ReadonlyArray<{ id: ChordTypeId; label: string; suffix: string; intervals: readonly number[] }> = [
  { id: "maj", label: "Major", suffix: "", intervals: [0, 4, 7] },
  { id: "min", label: "Minor", suffix: "m", intervals: [0, 3, 7] },
  { id: "add9", label: "Add 9", suffix: "add9", intervals: [0, 2, 4, 7] },
  { id: "madd9", label: "Minor add 9", suffix: "m(add9)", intervals: [0, 2, 3, 7] },
  { id: "maj7", label: "Major 7", suffix: "maj7", intervals: [0, 4, 7, 11] },
  { id: "m7", label: "Minor 7", suffix: "m7", intervals: [0, 3, 7, 10] },
  { id: "7", label: "Dominant 7", suffix: "7", intervals: [0, 4, 7, 10] },
  { id: "maj9", label: "Major 9", suffix: "maj9", intervals: [0, 4, 7, 11, 14] },
  { id: "m9", label: "Minor 9", suffix: "m9", intervals: [0, 3, 7, 10, 14] },
];

export const PROGRESSIONS: ReadonlyArray<{ id: ProgressionId; label: string }> = [
  { id: "pop", label: "I - V - vi - IV" },
  { id: "cadence", label: "I - IV - V - I" },
  { id: "ii-V-I", label: "ii7 - V7 - Imaj7" },
];

export const CIRCLE_OF_FOURTHS = [0, 5, 10, 3, 8, 1, 6, 11, 4, 9, 2, 7] as const;

const ROOT_NAMES = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"] as const;

export function keyName(pc: number): string {
  return ROOT_NAMES[pitchClass(pc)]!;
}

export interface PracticePrompt {
  id: string;
  /** Stable spaced-repetition card key, e.g. "6:maj7" for Gbmaj7. */
  cardId: string;
  keyPc: number;
  meta: string;
  symbol: string;
  rootPc: number;
  lh: number[];
  rh: number[];
  handHint: string;
}

function bassMidi(pc: number): number {
  const n = 36 + pitchClass(pc);
  return n < 40 ? n + 12 : n;
}

function voiceClose(intervals: readonly number[], rootPc: number, anchor = 60): number[] {
  let notes = intervals.map((iv) => 60 + pitchClass(rootPc) + iv);
  while (notes[0]! > anchor + 6) notes = notes.map((n) => n - 12);
  while (notes[0]! < anchor - 6) notes = notes.map((n) => n + 12);
  return notes.sort((a, b) => a - b);
}

function voiceSmooth(pcs: number[], center = 64): number[] {
  return pcs
    .map((raw) => {
      const pc = pitchClass(raw);
      let best = 60 + pc;
      let dist = Math.abs(best - center);
      for (const oct of [48, 60, 72]) {
        const cand = oct + pc;
        const d = Math.abs(cand - center);
        if (d < dist) {
          best = cand;
          dist = d;
        }
      }
      return best;
    })
    .sort((a, b) => a - b);
}

/**
 * Builds a single chord prompt in the chosen voicing style:
 * - close: right hand only in root position
 * - bass: LH root + RH full chord
 * - spread: LH 1+5 + RH root-dropped upper tones
 * - shell: LH 1+7 (or 1+3 on triads) + RH colour tones
 */
export function buildChordPrompt(
  rootPc: number,
  typeId: ChordTypeId,
  voicing: VoicingMode,
  id: string,
): PracticePrompt {
  const pc = pitchClass(rootPc);
  const root = keyName(pc);
  const type = CHORD_TYPES.find((t) => t.id === typeId) ?? CHORD_TYPES[0]!;
  const cId = cardId(pc, typeId);

  if (voicing === "close") {
    const rh = voiceClose(type.intervals, pc, type.intervals.length >= 5 ? 58 : 60);
    return {
      id,
      cardId: cId,
      keyPc: pc,
      meta: type.label,
      symbol: `${root}${type.suffix}`,
      rootPc: pc,
      lh: [],
      rh,
      handHint: `RH ${root}${type.suffix}`,
    };
  }

  const bass = bassMidi(pc);

  if (voicing === "bass") {
    const rh = voiceClose(type.intervals, pc, type.intervals.length >= 5 ? 58 : 60);
    return {
      id,
      cardId: cId,
      keyPc: pc,
      meta: type.label,
      symbol: `${root}${type.suffix}`,
      rootPc: pc,
      lh: [bass],
      rh,
      handHint: `LH ${root} · RH ${root}${type.suffix}`,
    };
  }

  if (voicing === "shell") {
    const hasMaj7 = typeId === "maj7" || typeId === "maj9";
    const hasMin7 = typeId === "m7" || typeId === "7" || typeId === "m9";
    if (hasMaj7 || hasMin7) {
      const sevIv = hasMaj7 ? 11 : 10;
      const thirdIv = typeId === "m7" || typeId === "m9" ? 3 : 4;
      const rhIvs = typeId === "maj9" || typeId === "m9" ? [thirdIv, 7, 14] : [thirdIv, 7];
      const sevLabel = hasMaj7 ? "7" : "♭7";
      const rhLabel =
        typeId === "m9" ? "♭3-5-9" : typeId === "maj9" ? "3-5-9" : typeId === "m7" ? "♭3-5" : "3-5";
      return {
        id,
        cardId: cId,
        keyPc: pc,
        meta: type.label,
        symbol: `${root}${type.suffix}`,
        rootPc: pc,
        lh: [bass, bass + sevIv],
        rh: voiceClose(rhIvs, pc, 60),
        handHint: `LH ${root}+${sevLabel} · RH ${rhLabel}`,
      };
    }
    // Triads and add9: LH 1+3 (or 1+b3), RH 5 (+ 9)
    const thirdIv = typeId === "min" || typeId === "madd9" ? 3 : 4;
    const rhIvs = typeId === "add9" || typeId === "madd9" ? [7, 14] : [7, 12];
    const thirdLabel = thirdIv === 3 ? "♭3" : "3";
    return {
      id,
      cardId: cId,
      keyPc: pc,
      meta: type.label,
      symbol: `${root}${type.suffix}`,
      rootPc: pc,
      lh: [bass, bass + thirdIv],
      rh: voiceClose(rhIvs, pc, 60),
      handHint: `LH ${root}+${thirdLabel} · RH ${typeId.includes("add9") ? "5-9" : "5-1"}`,
    };
  }

  // Spread voicing: LH 1+5, RH drops the doubled root on extended chords.
  const lh = [bass, bass + 7];

  if (typeId === "add9") {
    return {
      id,
      cardId: cId,
      keyPc: pc,
      meta: type.label,
      symbol: `${root}add9`,
      rootPc: pc,
      lh,
      rh: voiceClose([2, 4, 7], pc, 60),
      handHint: `LH ${root}+5 · RH 9-3-5`,
    };
  }

  if (typeId === "madd9") {
    return {
      id,
      cardId: cId,
      keyPc: pc,
      meta: type.label,
      symbol: `${root}m(add9)`,
      rootPc: pc,
      lh,
      rh: voiceClose([2, 3, 7], pc, 60),
      handHint: `LH ${root}+5 · RH 9-♭3-5`,
    };
  }

  if (typeId === "maj7") {
    return {
      id,
      cardId: cId,
      keyPc: pc,
      meta: type.label,
      symbol: `${root}maj7`,
      rootPc: pc,
      lh,
      rh: voiceClose([4, 7, 11], pc, 60),
      handHint: `LH ${root}+5 · RH 3-5-7`,
    };
  }

  if (typeId === "m7") {
    return {
      id,
      cardId: cId,
      keyPc: pc,
      meta: type.label,
      symbol: `${root}m7`,
      rootPc: pc,
      lh,
      rh: voiceClose([3, 7, 10], pc, 60),
      handHint: `LH ${root}+5 · RH ♭3-5-♭7`,
    };
  }

  if (typeId === "7") {
    return {
      id,
      cardId: cId,
      keyPc: pc,
      meta: type.label,
      symbol: `${root}7`,
      rootPc: pc,
      lh,
      rh: voiceClose([4, 7, 10], pc, 60),
      handHint: `LH ${root}+5 · RH 3-5-♭7`,
    };
  }

  if (typeId === "maj9") {
    return {
      id,
      cardId: cId,
      keyPc: pc,
      meta: type.label,
      symbol: `${root}maj9`,
      rootPc: pc,
      lh,
      rh: voiceClose([-1, 2, 4, 7], pc, 60),
      handHint: `LH ${root}+5 · RH 7-9-3-5`,
    };
  }

  if (typeId === "m9") {
    return {
      id,
      cardId: cId,
      keyPc: pc,
      meta: type.label,
      symbol: `${root}m9`,
      rootPc: pc,
      lh,
      rh: voiceClose([-2, 2, 3, 7], pc, 60),
      handHint: `LH ${root}+5 · RH ♭7-9-♭3-5`,
    };
  }

  return {
    id,
    cardId: cId,
    keyPc: pc,
    meta: type.label,
    symbol: `${root}${type.suffix}`,
    rootPc: pc,
    lh,
    rh: voiceClose(type.intervals, pc, 60),
    handHint: `LH ${root}+5 · RH ${root}${type.suffix}`,
  };
}

/** Builds one progression cycle (3 or 4 chords) in a single key with smooth right-hand voice leading. */
export function buildProgressionCycle(
  progression: ProgressionId,
  keyPc: number,
  twoHand: boolean,
  prefix: string,
): PracticePrompt[] {
  const pc = pitchClass(keyPc);
  const key: Key = { tonic: keyName(pc), mode: "major" };
  const scale = scaleNotes(key);
  const keyLabel = `${key.tonic} major`;

  if (progression === "ii-V-I") {
    const specs = [
      { deg: 1, roman: "ii7", suffix: "m7", typeId: "m7", guide: [3, 10], label: "♭3 + ♭7" },
      { deg: 4, roman: "V7", suffix: "7", typeId: "7", guide: [4, 10], label: "3 + ♭7" },
      { deg: 0, roman: "Imaj7", suffix: "maj7", typeId: "maj7", guide: [4, 11], label: "3 + 7" },
    ];
    return specs.map(({ deg, roman, suffix, typeId, guide, label }, i) => {
      const root = scale[deg]!;
      return {
        id: `${prefix}-${i}`,
        cardId: cardId(root.pitchClass, typeId),
        keyPc: pc,
        meta: `${roman} · ${keyLabel}`,
        symbol: `${root.name}${suffix}`,
        rootPc: root.pitchClass,
        lh: twoHand ? [bassMidi(root.pitchClass)] : [],
        rh: voiceSmooth(
          (twoHand ? guide : [0, ...guide]).map((iv) => root.pitchClass + iv),
          61,
        ),
        handHint: twoHand ? `LH ${root.name} · RH ${label}` : `RH ${root.name}${suffix}`,
      };
    });
  }

  const chords =
    progression === "cadence"
      ? [
          { deg: 0, roman: "I", suffix: "", typeId: "maj", ivs: [0, 4, 7] },
          { deg: 3, roman: "IV", suffix: "", typeId: "maj", ivs: [0, 4, 7] },
          { deg: 4, roman: "V", suffix: "", typeId: "maj", ivs: [0, 4, 7] },
          { deg: 0, roman: "I", suffix: "", typeId: "maj", ivs: [0, 4, 7] },
        ]
      : [
          { deg: 0, roman: "I", suffix: "", typeId: "maj", ivs: [0, 4, 7] },
          { deg: 4, roman: "V", suffix: "", typeId: "maj", ivs: [0, 4, 7] },
          { deg: 5, roman: "vi", suffix: "m", typeId: "min", ivs: [0, 3, 7] },
          { deg: 3, roman: "IV", suffix: "", typeId: "maj", ivs: [0, 4, 7] },
        ];

  return chords.map(({ deg, roman, suffix, typeId, ivs }, i) => {
    const root = scale[deg]!;
    const bass = bassMidi(root.pitchClass);
    return {
      id: `${prefix}-${i}`,
      cardId: cardId(root.pitchClass, typeId),
      keyPc: pc,
      meta: `${roman} · ${keyLabel}`,
      symbol: `${root.name}${suffix}`,
      rootPc: root.pitchClass,
      lh: twoHand ? [bass, bass + 7] : [],
      rh: voiceSmooth(ivs.map((iv) => root.pitchClass + iv), 64),
      handHint: twoHand ? `LH ${root.name}+5 · RH ${root.name}${suffix}` : `RH ${root.name}${suffix}`,
    };
  });
}

/** Generates a fresh adaptive batch of prompts weighted towards weak / due chords. */
export function nextBatch(
  config: PracticeConfig,
  memory: MemoryMap,
  seedCounter: number,
  lastCardId?: string,
): PracticePrompt[] {
  const keys = config.keys.length ? config.keys : [0];
  const types = config.chordTypes.length ? config.chordTypes : (["maj"] as ChordTypeId[]);

  if (config.mode === "progressions") {
    const twoHand = config.voicing !== "close";
    const pickedKeys = sampleWeighted(
      keys,
      (k) => chordWeight(memory, cardId(k, config.progression === "ii-V-I" ? "maj7" : "maj")),
      Math.max(2, Math.min(4, keys.length)),
      lastCardId,
      (k) => String(k),
    );
    const out: PracticePrompt[] = [];
    for (let i = 0; i < pickedKeys.length; i++) {
      out.push(...buildProgressionCycle(config.progression, pickedKeys[i]!, twoHand, `p-${seedCounter}-${i}`));
    }
    return out;
  }

  const pool: Array<{ pc: number; type: ChordTypeId; cid: string }> = [];
  for (const pc of keys) {
    for (const type of types) {
      pool.push({ pc, type, cid: cardId(pc, type) });
    }
  }
  const batchSize = Math.max(8, Math.min(14, pool.length));
  const picked = sampleWeighted(
    pool,
    (item) => chordWeight(memory, item.cid),
    batchSize,
    lastCardId,
    (item) => item.cid,
  );
  return picked.map((item, i) => buildChordPrompt(item.pc, item.type, config.voicing, `c-${seedCounter}-${i}`));
}

export interface MatchResult {
  matched: boolean;
  missingPcs: Set<number>;
  extraMidi: Set<number>;
}

/**
 * Matches live played notes against a prompt.
 * Checks that every required chord tone is sounding with the right bass note, allows octave doublings
 * (and allows doubling the root in the right hand even on root-dropped two-hand guides).
 */
export function matchPrompt(playedMidi: readonly number[], prompt: PracticePrompt): MatchResult {
  const requiredPcs = new Set<number>([...prompt.lh, ...prompt.rh].map(pitchClass));
  const playedPcs = new Set<number>(playedMidi.map(pitchClass));
  const missingPcs = new Set<number>();
  for (const pc of requiredPcs) {
    if (!playedPcs.has(pc)) missingPcs.add(pc);
  }
  const extraMidi = new Set<number>();
  for (const m of playedMidi) {
    if (!requiredPcs.has(pitchClass(m))) extraMidi.add(m);
  }

  let bassOk = true;
  if (prompt.lh.length > 0 && playedMidi.length > 0) {
    const lowestPlayed = Math.min(...playedMidi);
    const expectedBassPc = pitchClass(Math.min(...prompt.lh));
    bassOk = pitchClass(lowestPlayed) === expectedBassPc;
  }

  const matched = playedMidi.length > 0 && missingPcs.size === 0 && extraMidi.size === 0 && bassOk;
  return { matched, missingPcs, extraMidi };
}

const CONFIG_KEY = "mediant.practice.config";
const VALID_TYPES = new Set<ChordTypeId>(CHORD_TYPES.map((t) => t.id));

export function loadPracticeConfig(): PracticeConfig {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (!raw) return DEFAULT_CONFIG;
    const parsed = JSON.parse(raw) as Partial<PracticeConfig>;
    const chordTypes = Array.isArray(parsed.chordTypes)
      ? parsed.chordTypes.filter((t): t is ChordTypeId => VALID_TYPES.has(t as ChordTypeId))
      : DEFAULT_CONFIG.chordTypes;
    const voicing =
      parsed.voicing === "close" || parsed.voicing === "bass" || parsed.voicing === "spread" || parsed.voicing === "shell"
        ? parsed.voicing
        : DEFAULT_CONFIG.voicing;
    return {
      mode: parsed.mode === "progressions" ? "progressions" : "chords",
      voicing,
      keys: Array.isArray(parsed.keys) && parsed.keys.length ? parsed.keys : DEFAULT_CONFIG.keys,
      chordTypes: chordTypes.length ? chordTypes : DEFAULT_CONFIG.chordTypes,
      progression: parsed.progression === "pop" || parsed.progression === "cadence" || parsed.progression === "ii-V-I" ? parsed.progression : DEFAULT_CONFIG.progression,
      showKeys: parsed.showKeys === "on" || parsed.showKeys === "delay" || parsed.showKeys === "off" ? parsed.showKeys : DEFAULT_CONFIG.showKeys,
      timerSec:
        parsed.timerSec === 0 || parsed.timerSec === 60 || parsed.timerSec === 120 || parsed.timerSec === 300
          ? parsed.timerSec
          : DEFAULT_CONFIG.timerSec,
    };
  } catch {
    return DEFAULT_CONFIG;
  }
}

export function savePracticeConfig(config: PracticeConfig): void {
  try {
    localStorage.setItem(CONFIG_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage failures.
  }
}
