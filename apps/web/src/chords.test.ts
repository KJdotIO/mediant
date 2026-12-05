import { describe, expect, it } from "vitest";
import { diatonicQualitiesForRoot, keyChords, parseChordQuery, QUALITIES, rootsForKey, voicingsOf } from "./chords.ts";

describe("parseChordQuery", () => {
  it.each([
    ["Fm11", 5, "m11"],
    ["Bø7", 11, "m7b5"],
    ["CΔ9", 0, "maj9"],
    ["D-9", 2, "m9"],
    ["Ab13", 8, "13"],
    ["F#m7b5", 6, "m7b5"],
    ["G7alt", 7, "7alt"],
    ["C", 0, "maj"],
    ["Eb°7", 3, "dim7"],
    ["D diminished", 2, "dim"],
    ["D minor", 2, "min"],
    ["D augmented", 2, "aug"],
    ["D sus", 2, "sus4"],
    ["A#m7", 10, "m7"],
    ["B flat minor 7", 10, "m7"],
    ["F sharp half diminished", 6, "m7b5"],
  ] as const)("parses %s as pc=%i quality=%s", (query, rootPc, qualityId) => {
    const parsed = parseChordQuery(query);
    expect(parsed).not.toBeNull();
    expect(parsed!.rootPc).toBe(rootPc);
    expect(parsed!.quality.id).toBe(qualityId);
  });
});

describe("voicingsOf", () => {
  it("builds root, 1st, 2nd inversions for a triad", () => {
    const maj = QUALITIES.find((q) => q.id === "maj")!;
    const voicings = voicingsOf(0, maj);
    expect(voicings.map((v) => v.label)).toEqual(["Root", "1st", "2nd"]);
    expect(voicings[0]!.notes.map((n) => n % 12)).toEqual([0, 4, 7]);
    expect(voicings[1]!.notes.map((n) => n % 12)).toEqual([4, 7, 0]);
    expect(voicings[2]!.notes.map((n) => n % 12)).toEqual([7, 0, 4]);
  });

  it("includes Drop 2 and Rootless for a seventh chord", () => {
    const maj7 = QUALITIES.find((q) => q.id === "maj7")!;
    const voicings = voicingsOf(0, maj7);
    expect(voicings.map((v) => v.label)).toEqual(["Root", "1st", "2nd", "3rd", "Drop 2", "Rootless"]);
    const rootless = voicings.find((v) => v.id === "rootless")!;
    expect(rootless.notes.every((n) => n % 12 !== 0)).toBe(true);
  });
});

describe("rootsForKey", () => {
  it("respells black keys as sharps in C# minor and marks the 7 scale degrees", () => {
    const roots = rootsForKey({ tonic: "C#", mode: "minor" });
    expect(roots.filter((r) => r.inKey).map((r) => r.name)).toEqual(["C#", "D#", "E", "F#", "G#", "A", "B"]);
    expect(roots[1]!.name).toBe("C#");
    expect(roots[3]!.name).toBe("D#");
    expect(roots[8]!.name).toBe("G#");
  });

  it("marks all 12 roots active when no key is set", () => {
    const roots = rootsForKey(undefined);
    expect(roots.every((r) => r.inKey)).toBe(true);
    expect(roots[1]!.name).toBe("Db");
  });
});

describe("diatonicQualitiesForRoot", () => {
  it("finds diatonic qualities on a scale degree and none outside the scale", () => {
    const cMajor = { tonic: "C", mode: "major" as const };
    const onD = diatonicQualitiesForRoot(cMajor, 2);
    expect(onD.has("min")).toBe(true);
    expect(onD.has("m7")).toBe(true);
    expect(onD.has("m9")).toBe(true);
    expect(onD.has("maj7")).toBe(false);
    expect(diatonicQualitiesForRoot(cMajor, 1).size).toBe(0);
  });
});

describe("keyChords", () => {
  it("builds diatonic and borrowed chords for C# minor", () => {
    const { diatonic, borrowed } = keyChords({ tonic: "C#", mode: "minor" }, "sevenths");
    expect(diatonic.map((c) => `${c.roman}:${c.rootName}:${c.qualityId}`)).toEqual([
      "i7:C#:m7",
      "iiø7:D#:m7b5",
      "♭IIImaj7:E:maj7",
      "iv7:F#:m7",
      "v7:G#:m7",
      "♭VImaj7:A:maj7",
      "♭VII7:B:7",
    ]);
    expect(borrowed[0]).toMatchObject({ roman: "V7", rootName: "G#", qualityId: "7" });
    expect(borrowed[2]).toMatchObject({ roman: "♭IImaj7", rootName: "D", qualityId: "maj7" });
  });

  it("builds diatonic and borrowed chords for C major", () => {
    const { diatonic, borrowed } = keyChords({ tonic: "C", mode: "major" }, "triads");
    expect(diatonic.map((c) => `${c.roman}:${c.rootName}:${c.qualityId}`)).toEqual([
      "I:C:maj",
      "ii:D:min",
      "iii:E:min",
      "IV:F:maj",
      "V:G:maj",
      "vi:A:min",
      "vii°:B:dim",
    ]);
    expect(borrowed.map((c) => `${c.roman}:${c.rootName}:${c.qualityId}`)).toEqual([
      "iv:F:min",
      "♭VI:Ab:maj",
      "♭VII:Bb:maj",
      "V/vi:E:7",
      "V/ii:A:7",
      "V/V:D:7",
    ]);
  });
});
