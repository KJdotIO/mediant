import { describe, expect, it } from "vitest";
import { buildChordPrompt, buildProgressionCycle, DEFAULT_CONFIG, matchPrompt, nextBatch } from "./drills.ts";

describe("practice engine", () => {
  it("builds Close, Bass, Spread, and Shell voicings cleanly", () => {
    // Spread Gadd9: LH G+D, RH A-B-D (9-3-5)
    const gadd9 = buildChordPrompt(7, "add9", "spread", "gadd9");
    expect(gadd9.symbol).toBe("Gadd9");
    expect(gadd9.lh.map((n) => n % 12)).toEqual([7, 2]);
    expect(gadd9.rh.map((n) => n % 12).sort((a, b) => a - b)).toEqual([2, 9, 11]);

    // Spread Am9: LH A+E, RH G-B-C-E (b7-9-b3-5)
    const am9 = buildChordPrompt(9, "m9", "spread", "am9");
    expect(am9.symbol).toBe("Am9");
    expect(am9.lh.map((n) => n % 12)).toEqual([9, 4]);
    expect(am9.rh.map((n) => n % 12).sort((a, b) => a - b)).toEqual([0, 4, 7, 11]);

    // Shell Dbmaj7: LH Db+C, RH F+Ab
    const dbShell = buildChordPrompt(1, "maj7", "shell", "dbshell");
    expect(dbShell.lh.map((n) => n % 12)).toEqual([1, 0]);
    expect(dbShell.rh.map((n) => n % 12).sort((a, b) => a - b)).toEqual([5, 8]);

    // Close Cmaj7: RH only
    const close = buildChordPrompt(0, "maj7", "close", "close");
    expect(close.lh).toEqual([]);
    expect(close.rh.map((n) => n % 12)).toEqual([0, 4, 7, 11]);
  });

  it("builds smooth progressions across chosen keys", () => {
    const cycle = buildProgressionCycle("ii-V-I", 0, true, "p");
    expect(cycle.map((p) => p.symbol)).toEqual(["Dm7", "G7", "Cmaj7"]);
    const batch = nextBatch({ ...DEFAULT_CONFIG, mode: "progressions", keys: [0, 5], progression: "ii-V-I" }, {}, 0);
    expect(batch.length).toBeGreaterThanOrEqual(6);
  });

  it("matches exact voicings and octave doublings, and rejects wrong bass or extra notes", () => {
    const prompt = buildChordPrompt(0, "maj", "spread", "t");
    const exact = [...prompt.lh, ...prompt.rh];
    expect(matchPrompt(exact, prompt).matched).toBe(true);
    expect(matchPrompt([36, ...exact], prompt).matched).toBe(true);
    expect(matchPrompt([40, 60, 64, 67], prompt).matched).toBe(false);

    const extra = matchPrompt([...exact, 61], prompt);
    expect(extra.matched).toBe(false);
    expect(extra.extraMidi.has(61)).toBe(true);
  });
});
