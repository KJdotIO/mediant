import { describe, expect, it } from "vitest";
import { cardId, chordWeight, gradeAttempt, IDLE_CUTOFF_MS, recordAttempt, sampleWeighted, type MemoryMap } from "./scheduler.ts";

describe("adaptive chord scheduler", () => {
  it("grades fast clean hits as easy, slips as hard/again, and ignores idle pause outliers", () => {
    expect(gradeAttempt(1100, 0, false)).toBe("easy");
    expect(gradeAttempt(2400, 0, false)).toBe("good");
    expect(gradeAttempt(1500, 1, false)).toBe("hard");
    expect(gradeAttempt(1200, 2, false)).toBe("again");
    expect(gradeAttempt(900, 0, true)).toBe("again");

    // Talking for 30s on a chord doesn't corrupt its rolling avgMs or grade it as hard.
    let mem: MemoryMap = {};
    const first = recordAttempt(mem, cardId(2, "m7"), 1400, 0, false, 1000);
    mem = first.memory;
    const afterIdle = recordAttempt(mem, cardId(2, "m7"), IDLE_CUTOFF_MS + 20_000, 0, false, 40_000);
    expect(afterIdle.grade).toBe("good");
    expect(afterIdle.memory[cardId(2, "m7")]!.avgMs).toBe(1400);
  });

  it("weights difficult black-key chords higher than mastered white-key chords", () => {
    const now = 10_000_000;
    let mem: MemoryMap = {};
    // Master Cmaj7
    for (let i = 0; i < 3; i++) {
      mem = recordAttempt(mem, cardId(0, "maj7"), 950, 0, false, now).memory;
    }
    // Struggle on Gbmaj7
    mem = recordAttempt(mem, cardId(6, "maj7"), 4200, 2, true, now).memory;

    const wC = chordWeight(mem, cardId(0, "maj7"), now);
    const wGb = chordWeight(mem, cardId(6, "maj7"), now);
    expect(wGb).toBeGreaterThan(wC * 3);
  });

  it("samples weighted items without immediate duplicates", () => {
    const picked = sampleWeighted(["A", "B", "C"], (x) => (x === "B" ? 10 : 1), 12, "B", (x) => x);
    expect(picked).toHaveLength(12);
    expect(picked[0]).not.toBe("B");
    for (let i = 1; i < picked.length; i++) {
      expect(picked[i]).not.toBe(picked[i - 1]);
    }
  });
});
