import { scaleNotes, type Key } from "@mediant/theory";

export type ChordCategory = "Triads" | "Sevenths" | "Extensions" | "Altered";

export interface ChordQuality {
  id: string;
  /** ASCII suffix for symbol formatting, e.g. "", "m", "maj7", "m7b5". */
  suffix: string;
  name: string;
  category: ChordCategory;
  /** Semitone intervals above the root (0 = root). */
  intervals: readonly number[];
}

export interface ChordVoicing {
  id: string;
  label: string;
  notes: number[];
}

export const ROOTS: ReadonlyArray<{ name: string; pc: number }> = [
  { name: "C", pc: 0 },
  { name: "Db", pc: 1 },
  { name: "D", pc: 2 },
  { name: "Eb", pc: 3 },
  { name: "E", pc: 4 },
  { name: "F", pc: 5 },
  { name: "F#", pc: 6 },
  { name: "G", pc: 7 },
  { name: "Ab", pc: 8 },
  { name: "A", pc: 9 },
  { name: "Bb", pc: 10 },
  { name: "B", pc: 11 },
];

export const CATEGORIES: readonly ChordCategory[] = ["Triads", "Sevenths", "Extensions", "Altered"];

export const QUALITIES: readonly ChordQuality[] = [
  // Triads & 6ths
  { id: "maj", suffix: "", name: "Major", category: "Triads", intervals: [0, 4, 7] },
  { id: "min", suffix: "m", name: "Minor", category: "Triads", intervals: [0, 3, 7] },
  { id: "dim", suffix: "dim", name: "Diminished", category: "Triads", intervals: [0, 3, 6] },
  { id: "aug", suffix: "aug", name: "Augmented", category: "Triads", intervals: [0, 4, 8] },
  { id: "sus2", suffix: "sus2", name: "Suspended 2", category: "Triads", intervals: [0, 2, 7] },
  { id: "sus4", suffix: "sus4", name: "Suspended 4", category: "Triads", intervals: [0, 5, 7] },
  { id: "6", suffix: "6", name: "Major 6", category: "Triads", intervals: [0, 4, 7, 9] },
  { id: "m6", suffix: "m6", name: "Minor 6", category: "Triads", intervals: [0, 3, 7, 9] },

  // Sevenths
  { id: "maj7", suffix: "maj7", name: "Major 7", category: "Sevenths", intervals: [0, 4, 7, 11] },
  { id: "7", suffix: "7", name: "Dominant 7", category: "Sevenths", intervals: [0, 4, 7, 10] },
  { id: "m7", suffix: "m7", name: "Minor 7", category: "Sevenths", intervals: [0, 3, 7, 10] },
  { id: "m7b5", suffix: "m7b5", name: "Half-diminished", category: "Sevenths", intervals: [0, 3, 6, 10] },
  { id: "dim7", suffix: "dim7", name: "Diminished 7", category: "Sevenths", intervals: [0, 3, 6, 9] },
  { id: "mmaj7", suffix: "m(maj7)", name: "Minor-major 7", category: "Sevenths", intervals: [0, 3, 7, 11] },
  { id: "7sus4", suffix: "7sus4", name: "Dominant 7 sus4", category: "Sevenths", intervals: [0, 5, 7, 10] },

  // Extensions
  { id: "add9", suffix: "add9", name: "Add 9", category: "Extensions", intervals: [0, 4, 7, 14] },
  { id: "maj9", suffix: "maj9", name: "Major 9", category: "Extensions", intervals: [0, 4, 7, 11, 14] },
  { id: "9", suffix: "9", name: "Dominant 9", category: "Extensions", intervals: [0, 4, 7, 10, 14] },
  { id: "m9", suffix: "m9", name: "Minor 9", category: "Extensions", intervals: [0, 3, 7, 10, 14] },
  { id: "m11", suffix: "m11", name: "Minor 11", category: "Extensions", intervals: [0, 3, 7, 10, 14, 17] },
  { id: "13", suffix: "13", name: "Dominant 13", category: "Extensions", intervals: [0, 4, 7, 10, 14, 21] },
  { id: "maj13", suffix: "maj13", name: "Major 13", category: "Extensions", intervals: [0, 4, 7, 11, 14, 21] },
  { id: "69", suffix: "6/9", name: "Six-nine", category: "Extensions", intervals: [0, 4, 7, 9, 14] },

  // Altered
  { id: "7b9", suffix: "7b9", name: "Dominant 7♭9", category: "Altered", intervals: [0, 4, 7, 10, 13] },
  { id: "7#9", suffix: "7#9", name: "Dominant 7♯9", category: "Altered", intervals: [0, 4, 7, 10, 15] },
  { id: "7#11", suffix: "7#11", name: "Lydian dominant", category: "Altered", intervals: [0, 4, 7, 10, 18] },
  { id: "7b13", suffix: "7b13", name: "Dominant 7♭13", category: "Altered", intervals: [0, 4, 7, 10, 20] },
  { id: "maj7#11", suffix: "maj7#11", name: "Major 7♯11", category: "Altered", intervals: [0, 4, 7, 11, 18] },
  { id: "7alt", suffix: "7b9b13", name: "Altered dominant", category: "Altered", intervals: [0, 4, 10, 13, 20] },
];

const PC_BY_LETTER: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** Fits a sorted array of MIDI notes into a comfortable central piano register around C3–C5. */
function centerNotes(notes: number[]): number[] {
  const out = [...notes].sort((a, b) => a - b);
  while (out[0]! < 45 && out.at(-1)! <= 72) {
    for (let i = 0; i < out.length; i++) out[i]! += 12;
  }
  while (out.at(-1)! > 79 && out[0]! >= 52) {
    for (let i = 0; i < out.length; i++) out[i]! -= 12;
  }
  return out;
}

/**
 * Generates standard inversions (Root, 1st, 2nd, 3rd) plus Drop 2 (for 4-note chords)
 * and Rootless (for extended/7th chords) voicings for a given root pitch class and quality.
 */
export function voicingsOf(rootPc: number, quality: ChordQuality): ChordVoicing[] {
  const base = (rootPc >= 9 ? 48 : 60) + rootPc - (quality.intervals.at(-1)! > 12 ? 12 : 0);
  const rootNotes = centerNotes(quality.intervals.map((iv) => base + iv));
  const result: ChordVoicing[] = [{ id: "root", label: "Root", notes: rootNotes }];

  // Close-position inversions (rotate lowest note up an octave while keeping strictly ascending).
  const maxInv = Math.min(3, quality.intervals.length - 1);
  let prev = rootNotes;
  const invLabels = ["1st", "2nd", "3rd"] as const;
  for (let i = 0; i < maxInv; i++) {
    const [lowest, ...rest] = prev;
    let raised = lowest! + 12;
    while (raised <= rest.at(-1)!) raised += 12;
    const next = centerNotes([...rest, raised]);
    result.push({ id: `inv${i + 1}`, label: invLabels[i]!, notes: next });
    prev = next;
  }

  // Drop 2 voicing for 4-note chords: drop the second-highest note down an octave.
  if (quality.intervals.length === 4) {
    const close = rootNotes;
    const drop2 = centerNotes([close[2]! - 12, close[0]!, close[1]!, close[3]!]);
    result.push({ id: "drop2", label: "Drop 2", notes: drop2 });
  }

  // Rootless Type A voicing for 4+ note chords (3-5-7-9 stack without root).
  if (quality.intervals.length >= 4 && quality.category !== "Triads") {
    const withoutRoot = quality.intervals.slice(1).map((iv) => base + iv);
    const rootless = centerNotes(withoutRoot);
    result.push({ id: "rootless", label: "Rootless", notes: rootless });
  }

  return result;
}

/** Parses a free-text chord query such as "Fm11", "Bø7", "CΔ9", "D minor", "D diminished", or "B flat minor 7". */
export function parseChordQuery(raw: string): { rootPc: number; quality: ChordQuality } | null {
  const cleaned = raw
    .trim()
    .replace(/\bflat\b/gi, "b")
    .replace(/\bsharp\b/gi, "#")
    .replace(/\s+([#b♯♭])(?=\s|$)/g, "$1");
  if (!cleaned) return null;
  const match = /^([A-Ga-g])([#b♯♭]?)\s*(.*)$/.exec(cleaned);
  if (!match) return null;
  const [, letterRaw, accRaw = "", restRaw = ""] = match;
  let pc = PC_BY_LETTER[letterRaw!.toUpperCase()]!;
  if (accRaw === "#" || accRaw === "♯") pc = (pc + 1) % 12;
  else if (accRaw === "b" || accRaw === "♭") pc = (pc + 11) % 12;

  // Normalise natural-language names, jazz symbols, and common aliases to ASCII suffixes.
  const norm = restRaw
    .trim()
    .replace(/♭/g, "b")
    .replace(/♯/g, "#")
    .replace(/^half[- ]?dim(inished)?\s*7?$/i, "m7b5")
    .replace(/^diminished/i, "dim")
    .replace(/^augmented/i, "aug")
    .replace(/^major/i, "maj")
    .replace(/^minor/i, "m")
    .replace(/^suspended/i, "sus")
    .replace(/^sus$/i, "sus4")
    .replace(/\s+/g, "")
    .replace(/^Δ/, "maj")
    .replace(/^ø7?$/, "m7b5")
    .replace(/^°7$/, "dim7")
    .replace(/^°$/, "dim")
    .replace(/^\+$/, "aug")
    .replace(/^-(?=$|[0-9Δ(])/, "m")
    .replace(/^-Δ7$/, "m(maj7)")
    .replace(/^min/i, "m")
    .replace(/^M7$/, "maj7")
    .replace(/^M9$/, "maj9")
    .replace(/^M13$/, "maj13")
    .replace(/^maj$/i, "")
    .replace(/^alt$/i, "7b9b13")
    .replace(/^7alt$/i, "7b9b13")
    .toLowerCase();

  const exact = QUALITIES.find((q) => q.suffix.toLowerCase() === norm || q.id.toLowerCase() === norm);
  if (exact) return { rootPc: pc, quality: exact };
  const prefix = QUALITIES.find((q) => q.suffix.toLowerCase().startsWith(norm) || q.name.toLowerCase().includes(norm));
  if (prefix) return { rootPc: pc, quality: prefix };
  return null;
}

export interface KeyRootOption {
  name: string;
  pc: number;
  inKey: boolean;
}

export interface KeyChord {
  roman: string;
  rootPc: number;
  rootName: string;
  qualityId: string;
}

export type KeyChordStyle = "triads" | "sevenths";

const SHARP_ROOTS = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;
const FLAT_ROOTS = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"] as const;

/**
 * Returns the 12 chromatic root buttons spelled for the active key (or standard defaults when no key is set),
 * marking which 7 pitch classes belong to the key's scale.
 */
export function rootsForKey(key?: Key): KeyRootOption[] {
  if (!key) return ROOTS.map((r) => ({ ...r, inKey: true }));
  const scale = scaleNotes(key);
  const inScale = new Map(scale.map((n) => [n.pitchClass, n.name]));
  const hasSharp = scale.some((n) => n.name.includes("#"));
  const hasFlat = scale.some((n) => n.name.includes("b"));
  const fallback =
    hasSharp && !hasFlat ? SHARP_ROOTS : hasFlat && !hasSharp ? FLAT_ROOTS : ROOTS.map((r) => r.name);
  return Array.from({ length: 12 }, (_, pc) => ({
    pc,
    name: inScale.get(pc) ?? fallback[pc]!,
    inKey: inScale.has(pc),
  }));
}

/** Returns quality IDs whose notes all sit inside the active key's scale on the given root. */
export function diatonicQualitiesForRoot(key: Key, rootPc: number): Set<string> {
  const scalePcs = new Set(scaleNotes(key).map((n) => n.pitchClass));
  const ids = new Set<string>();
  if (!scalePcs.has(rootPc)) return ids;
  for (const q of QUALITIES) {
    if (q.intervals.every((iv) => scalePcs.has((rootPc + iv) % 12))) {
      ids.add(q.id);
    }
  }
  return ids;
}

/**
 * Returns the 7 diatonic chords for a key plus 6 common borrowed chords and secondary dominants,
 * spelled for that key.
 */
export function keyChords(key: Key, style: KeyChordStyle): { diatonic: KeyChord[]; borrowed: KeyChord[] } {
  const scale = scaleNotes(key);
  const tonicPc = scale[0]!.pitchClass;
  const roots = rootsForKey(key);
  const isSeventh = style === "sevenths";

  const onDegree = (deg: number, roman: string, qualityId: string): KeyChord => ({
    roman,
    rootPc: scale[deg]!.pitchClass,
    rootName: scale[deg]!.name,
    qualityId,
  });

  const onOffset = (semitones: number, roman: string, qualityId: string, preferFlat: boolean): KeyChord => {
    const pc = (tonicPc + semitones) % 12;
    return {
      roman,
      rootPc: pc,
      rootName: preferFlat ? FLAT_ROOTS[pc]! : roots[pc]!.name,
      qualityId,
    };
  };

  if (key.mode === "major") {
    const diatonic: KeyChord[] = isSeventh
      ? [
          onDegree(0, "Imaj7", "maj7"),
          onDegree(1, "ii7", "m7"),
          onDegree(2, "iii7", "m7"),
          onDegree(3, "IVmaj7", "maj7"),
          onDegree(4, "V7", "7"),
          onDegree(5, "vi7", "m7"),
          onDegree(6, "viiø7", "m7b5"),
        ]
      : [
          onDegree(0, "I", "maj"),
          onDegree(1, "ii", "min"),
          onDegree(2, "iii", "min"),
          onDegree(3, "IV", "maj"),
          onDegree(4, "V", "maj"),
          onDegree(5, "vi", "min"),
          onDegree(6, "vii°", "dim"),
        ];

    const borrowed: KeyChord[] = [
      onDegree(3, isSeventh ? "iv7" : "iv", isSeventh ? "m7" : "min"),
      onOffset(8, isSeventh ? "♭VImaj7" : "♭VI", isSeventh ? "maj7" : "maj", true),
      onOffset(10, isSeventh ? "♭VII7" : "♭VII", isSeventh ? "7" : "maj", true),
      onDegree(2, "V/vi", "7"),
      onDegree(5, "V/ii", "7"),
      onDegree(1, "V/V", "7"),
    ];
    return { diatonic, borrowed };
  }

  const diatonic: KeyChord[] = isSeventh
    ? [
        onDegree(0, "i7", "m7"),
        onDegree(1, "iiø7", "m7b5"),
        onDegree(2, "♭IIImaj7", "maj7"),
        onDegree(3, "iv7", "m7"),
        onDegree(4, "v7", "m7"),
        onDegree(5, "♭VImaj7", "maj7"),
        onDegree(6, "♭VII7", "7"),
      ]
    : [
        onDegree(0, "i", "min"),
        onDegree(1, "ii°", "dim"),
        onDegree(2, "♭III", "maj"),
        onDegree(3, "iv", "min"),
        onDegree(4, "v", "min"),
        onDegree(5, "♭VI", "maj"),
        onDegree(6, "♭VII", "maj"),
      ];

  const borrowed: KeyChord[] = [
    onDegree(4, isSeventh ? "V7" : "V", isSeventh ? "7" : "maj"),
    onDegree(3, isSeventh ? "IV7" : "IV", isSeventh ? "7" : "maj"),
    onOffset(1, isSeventh ? "♭IImaj7" : "♭II", isSeventh ? "maj7" : "maj", true),
    onOffset(11, isSeventh ? "vii°7" : "vii°", isSeventh ? "dim7" : "dim", false),
    onDegree(0, "V/iv", "7"),
    onDegree(1, "V/V", "7"),
  ];
  return { diatonic, borrowed };
}
