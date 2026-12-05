export type Grade = "again" | "hard" | "good" | "easy";

export interface ChordMemory {
  /** 0.1 (easy) to 1.0 (hard). Starts at 0.5 for unseen chords. */
  difficulty: number;
  /** Stability in days (grows when you nail a chord cleanly, shrinks on slips). */
  stabilityDays: number;
  /** Timestamp (ms) when this chord is next due for review. */
  dueAt: number;
  /** Rolling average response time in ms (idle pauses excluded). */
  avgMs: number;
  /** Total completed reps. */
  reps: number;
  /** Total wrong-note slips recorded. */
  slips: number;
}

export type MemoryMap = Record<string, ChordMemory>;

const STORAGE_KEY = "mediant.practice.memory";
const DAY_MS = 86_400_000;
/** Pauses longer than this before landing a chord are treated as idle (e.g. talking) and excluded from avgMs. */
export const IDLE_CUTOFF_MS = 10_000;

export function cardId(rootPc: number, typeId: string): string {
  return `${((rootPc % 12) + 12) % 12}:${typeId}`;
}

export function loadMemory(): MemoryMap {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as MemoryMap) : {};
  } catch {
    return {};
  }
}

export function saveMemory(memory: MemoryMap): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(memory));
  } catch {
    // Ignore storage quota / private mode failures.
  }
}

export function clearMemory(): MemoryMap {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage failures.
  }
  return {};
}

/**
 * Automatically grades a landed chord from MIDI performance:
 * - usedHint or >= 2 wrong-note slips -> "again"
 * - 1 wrong-note slip or slow (> 3.5s) -> "hard"
 * - clean and fast (< 1.8s) -> "easy"
 * - otherwise -> "good"
 */
export function gradeAttempt(reactionMs: number, wrongSlips: number, usedHint: boolean): Grade {
  if (usedHint || wrongSlips >= 2) return "again";
  const effectiveMs = reactionMs > IDLE_CUTOFF_MS ? 2200 : reactionMs;
  if (wrongSlips === 1 || effectiveMs > 3500) return "hard";
  if (effectiveMs < 1800) return "easy";
  return "good";
}

/** Updates a chord's FSRS-inspired stability, difficulty, and due date after an attempt. */
export function recordAttempt(
  memory: MemoryMap,
  id: string,
  reactionMs: number,
  wrongSlips: number,
  usedHint: boolean,
  now = Date.now(),
): { memory: MemoryMap; grade: Grade } {
  const grade = gradeAttempt(reactionMs, wrongSlips, usedHint);
  const prev = memory[id];
  const isIdle = reactionMs > IDLE_CUTOFF_MS;
  const clampedMs = Math.max(150, Math.min(reactionMs, IDLE_CUTOFF_MS));

  const prevDiff = prev?.difficulty ?? 0.5;
  const prevStab = prev?.stabilityDays ?? 0.5;
  const prevAvg = prev?.avgMs ?? (isIdle ? 2200 : clampedMs);

  let difficulty = prevDiff;
  let stabilityDays = prevStab;
  if (grade === "again") {
    difficulty = Math.min(1, prevDiff + 0.16);
    stabilityDays = Math.max(0.25, prevStab * 0.45);
  } else if (grade === "hard") {
    difficulty = Math.min(1, prevDiff + 0.08);
    stabilityDays = Math.max(0.5, prevStab * 1.15);
  } else if (grade === "good") {
    difficulty = Math.max(0.1, prevDiff - 0.04);
    stabilityDays = Math.min(60, prevStab * 1.8);
  } else {
    difficulty = Math.max(0.1, prevDiff - 0.1);
    stabilityDays = Math.min(90, prevStab * 2.5);
  }

  const nextCard: ChordMemory = {
    difficulty: Number(difficulty.toFixed(3)),
    stabilityDays: Number(stabilityDays.toFixed(2)),
    dueAt: now + Math.round(stabilityDays * DAY_MS),
    avgMs: isIdle ? prevAvg : Math.round(prevAvg * 0.65 + clampedMs * 0.35),
    reps: (prev?.reps ?? 0) + 1,
    slips: (prev?.slips ?? 0) + wrongSlips,
  };

  const nextMemory: MemoryMap = { ...memory, [id]: nextCard };
  saveMemory(nextMemory);
  return { memory: nextMemory, grade };
}

/**
 * Computes an adaptive sampling weight for a chord inside a live practice session.
 * Due, difficult, slow, or unseen chords get much higher priority than mastered chords,
 * while mastered chords keep a small floor so they still appear occasionally as refreshers.
 */
export function chordWeight(memory: MemoryMap, id: string, now = Date.now()): number {
  const card = memory[id];
  if (!card) return 2.4; // Unseen chord: prioritise early discovery.
  const overdue = card.dueAt <= now ? 1.8 : 0.7;
  const speedFactor = Math.min(2.2, Math.max(0.5, card.avgMs / 1800));
  const diffFactor = 0.4 + card.difficulty * 2.2;
  return Math.max(0.25, overdue * speedFactor * diffFactor);
}

/** Picks `count` weighted items without back-to-back repeats (interleaved). */
export function sampleWeighted<T>(
  items: readonly T[],
  weightOf: (item: T) => number,
  count: number,
  lastKey?: string,
  keyOf?: (item: T) => string,
  rng: () => number = Math.random,
): T[] {
  if (!items.length || count <= 0) return [];
  const out: T[] = [];
  let prevKey = lastKey;

  for (let i = 0; i < count; i++) {
    const candidates =
      items.length > 1 && prevKey && keyOf ? items.filter((item) => keyOf(item) !== prevKey) : items;
    const weights = candidates.map((item) => Math.max(0.05, weightOf(item)));
    const total = weights.reduce((a, b) => a + b, 0);
    let r = rng() * total;
    let chosen = candidates[candidates.length - 1]!;
    for (let j = 0; j < candidates.length; j++) {
      r -= weights[j]!;
      if (r <= 0) {
        chosen = candidates[j]!;
        break;
      }
    }
    out.push(chosen);
    prevKey = keyOf ? keyOf(chosen) : undefined;
  }
  return out;
}
