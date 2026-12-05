import { identify, parseNote, type Reading } from "@mediant/theory";
import { describe, expect, it } from "vitest";
import { heldReading, noteGroups, octaveOf, ottava, pushHistory, releaseReading, RELEASE_WINDOW, styleSymbol, type Sample } from "./logic.ts";

const read = (notes: string): Reading => identify(notes.split(" ").map(parseNote))!;
const symbol = (reading: Reading | null) => (reading?.kind === "chord" ? reading.symbol : reading?.kind);

describe("heldReading", () => {
  it("holds the chord, not the last finger up, when keys lift unevenly", () => {
    const history: Sample[] = [
      { at: 0, reading: read("A3 C4 E4 G4") },
      { at: 1000, reading: read("C4 E4 G4") },
      { at: 1030, reading: read("E4 G4") },
      { at: 1060, reading: read("G4") },
    ];
    expect(symbol(heldReading(history, 1080))).toBe("Am7");
  });

  it("holds the remaining note when you let go of the chord slowly", () => {
    const history: Sample[] = [
      { at: 0, reading: read("A3 C4 E4 G4") },
      { at: 1000, reading: read("G4") },
    ];
    expect(heldReading(history, 1000 + RELEASE_WINDOW + 500)).toMatchObject({ kind: "note", name: "G" });
  });

  it("holds the whole chord when the pedal lifts", () => {
    const history: Sample[] = [{ at: 0, reading: read("C#3 E3 G#3 C#4 E4 G#4") }];
    expect(symbol(heldReading(history, 5000))).toBe("C#m");
  });
});

describe("noteGroups", () => {
  it("keeps one chip per note up to the limit", () => {
    expect(noteGroups(read("C4 E4 G4").notes).map((g) => `${g.name}×${g.count}`)).toEqual(["C×1", "E×1", "G×1"]);
  });

  it("groups by note name past the limit", () => {
    const notes = read("C#2 G#2 E3 C#4 E4 G#4 C#5 E5 G#5").notes;
    expect(noteGroups(notes).map((g) => `${g.name}:${g.degree}×${g.count}`)).toEqual(["C#:1×3", "G#:5×3", "E:b3×3"]);
  });
});

describe("ottava", () => {
  it.each([
    [[91], "treble", 0],
    [[96], "treble", 1],
    [[108], "treble", 2],
    [[29], "bass", 0],
    [[21], "bass", 1],
    [[], "bass", 0],
  ] as const)("shifts %j on the %s staff by %i octaves", (midi, clef, octaves) => {
    expect(ottava(midi, clef)).toBe(octaves);
  });
});

describe("octaveOf", () => {
  it("names middle C as C4 or C3", () => {
    expect(octaveOf(60, "C4")).toBe(4);
    expect(octaveOf(60, "C3")).toBe(3);
    expect(octaveOf(21, "C4")).toBe(0);
    expect(octaveOf(108, "C3")).toBe(7);
  });
});

describe("releaseReading", () => {
  const cmaj7 = read("C4 E4 G4 B4");
  const history: Sample[] = [{ at: 0, reading: cmaj7 }];

  it("keeps the whole chord while the keys come up unevenly", () => {
    const partial = read("C4 E4 G4");
    expect(symbol(releaseReading([...history, { at: 1000, reading: partial }], partial, 1030))).toBe("Cmaj7");
  });

  it("shows the smaller chord once you hold it past the release window", () => {
    const partial = read("C4 E4 G4");
    expect(symbol(releaseReading([...history, { at: 1000, reading: partial }], partial, 1000 + RELEASE_WINDOW + 1))).toBe("C");
  });

  it("shows a new note straight away", () => {
    const more = read("C4 E4 G4 B4 D5");
    expect(symbol(releaseReading([...history, { at: 1000, reading: more }], more, 1000))).toBe("Cmaj9");
  });
});

describe("styleSymbol", () => {
  it.each([
    ["Cmaj7", "CΔ7"],
    ["Cmaj9#11", "CΔ9♯11"],
    ["Bm7b5", "Bø7"],
    ["Bm7b5/D", "Bø7/D"],
    ["F#dim7", "F♯°7"],
    ["F#dim", "F♯°"],
    ["Dm9", "D-9"],
    ["Fm11", "F-11"],
    ["Cm", "C-"],
    ["Cm(maj7)", "C-Δ7"],
    ["Caug", "C+"],
    ["G13b9", "G13♭9"],
    ["Am7/C", "A-7/C"],
  ] as const)("formats %s in jazz style as %s", (input, expected) => {
    expect(styleSymbol(input, "jazz")).toBe(expected);
  });

  it("keeps standard style unchanged aside from accidentals", () => {
    expect(styleSymbol("Bm7b5", "standard")).toBe("Bm7♭5");
    expect(styleSymbol("Cmaj7", "standard")).toBe("Cmaj7");
  });
});

describe("pushHistory", () => {
  it("skips consecutive duplicates and caps length at 6", () => {
    let tape = pushHistory([], "Dm9", "ii9", 1);
    tape = pushHistory(tape, "Dm9", "ii9", 2);
    expect(tape.map((e) => e.symbol)).toEqual(["Dm9"]);
    for (const [i, sym] of ["G13", "Cmaj9", "A7b13", "Dm7", "G7", "C6"].entries()) {
      tape = pushHistory(tape, sym, undefined, i + 3);
    }
    expect(tape.map((e) => e.symbol)).toEqual(["G13", "Cmaj9", "A7b13", "Dm7", "G7", "C6"]);
  });
});
