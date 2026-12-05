import { NoteTracker, type NoteEvent } from "../notes.ts";

/** A note, pedal or clear event, at a time in seconds from the start of the take. */
export type TakeEvent = NoteEvent & { t: number };

export interface Take {
  id: string;
  number: number;
  /** The name you gave the take. Videos show it as their title. */
  name?: string;
  createdAt: number;
  /** Seconds. */
  duration: number;
  events: TakeEvent[];
  /** The metronome tempo when the take was recorded against it, otherwise null. */
  bpm: number | null;
  beats: number;
  key: string;
  /** Present when the take recorded an audio input. The sound itself is stored separately. */
  audio?: TakeAudio;
}

export interface TakeAudio {
  /** The take time, in seconds, at which the first recorded sample plays, after alignment. */
  offset: number;
  /** Whether the delay was measured from the recording, or only estimated. */
  aligned: boolean;
  source: string;
}

/** What to call a take: its name, or "Take 4" when it has none. */
export const takeLabel = (take: Pick<Take, "number" | "name">): string => take.name?.trim() || `Take ${take.number}`;

/** The start of a take's file names: its name in lower case with dashes, or "mediant-take-4". */
export function fileStem(take: Pick<Take, "number" | "name">): string {
  const slug = (take.name ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || `mediant-take-${take.number}`;
}

/** Plays an event into a tracker. `at` is when it happens, in milliseconds; without it, now. */
/**
 * Lays a title out in at most two lines. It stays on one line at full size if it fits, then
 * wraps onto two balanced lines, then shrinks, and only past the smallest size does the second
 * line end in an ellipsis. `measure` gives a text's width at a font size.
 */
export function fitTitle(
  title: string,
  width: number,
  sizes: { max: number; min: number },
  measure: (text: string, size: number) => number,
): { lines: string[]; size: number } {
  const words = title.trim().split(/\s+/).filter(Boolean);
  const whole = words.join(" ");
  const fits = (text: string, size: number) => measure(text, size) <= width;
  const cut = (text: string, size: number) => {
    let short = text;
    while (short.length > 1 && !fits(`${short}…`, size)) short = short.slice(0, -1).trimEnd();
    return `${short}…`;
  };
  if (fits(whole, sizes.max)) return { lines: [whole], size: sizes.max };
  for (let size = sizes.max; size >= sizes.min; size--) {
    let best: string[] | null = null;
    let widest = Infinity;
    for (let k = 1; k < words.length; k++) {
      const lines = [words.slice(0, k).join(" "), words.slice(k).join(" ")];
      const w = Math.max(...lines.map((line) => measure(line, size)));
      if (w <= width && w < widest) [best, widest] = [lines, w];
    }
    if (best) return { lines: best, size };
  }
  const size = sizes.min;
  let k = 0;
  while (k < words.length && fits(words.slice(0, k + 1).join(" "), size)) k++;
  if (k === 0) return { lines: [cut(whole, size)], size };
  const rest = words.slice(k).join(" ");
  return { lines: [words.slice(0, k).join(" "), fits(rest, size) ? rest : cut(rest, size)], size };
}

export function applyEvent(tracker: NoteTracker, event: NoteEvent, at?: number) {
  switch (event.type) {
    case "on":
      return tracker.noteOn(event.note, event.velocity, at);
    case "off":
      return tracker.noteOff(event.note, at);
    case "pedal":
      return tracker.setPedal(event.down, at);
    case "clear":
      return tracker.clear(at);
  }
}

/** The time the last sound ends: when no key is down and the pedal holds nothing. */
function lastSound(events: readonly TakeEvent[], stoppedAt: number): number {
  const tracker = new NoteTracker();
  let silentFrom: number | undefined;
  for (const event of events) {
    applyEvent(tracker, event);
    silentFrom = tracker.getSnapshot().notes.length === 0 ? event.t : undefined;
  }
  return silentFrom ?? stoppedAt;
}

export interface TrimOptions {
  leadIn: number;
  tail: number;
  /** Bar and beat lengths in seconds, when the take was recorded against the metronome. */
  grid?: { bar: number; beat: number } | undefined;
}

/**
 * Cuts the silence around a take down to the lead-in and tail. Against the metronome, the take
 * starts on a bar line instead, so it stays on the grid: the count-in goes, and so does any
 * whole bar before you come in. A first note up to a quarter of a beat early counts as the
 * downbeat. Returns null when nothing was played.
 */
export function trimTake(
  events: readonly TakeEvent[],
  stoppedAt: number,
  { leadIn, tail, grid }: TrimOptions,
): { events: TakeEvent[]; duration: number; shift: number } | null {
  const firstOn = events.find((e) => e.type === "on")?.t;
  if (firstOn === undefined) return null;
  const shift = grid ? Math.floor((firstOn + grid.beat / 4) / grid.bar) * grid.bar : Math.max(0, firstOn - leadIn);
  const end = Math.min(stoppedAt, lastSound(events, stoppedAt) + tail);
  return {
    events: events.map((e) => ({ ...e, t: Math.max(0, e.t - shift) })),
    duration: Math.max(end - shift, firstOn - shift + 0.1),
    shift,
  };
}

/** Steps through a take in time order and reports the notes sounding at each moment. */
export class TakeCursor {
  private index = 0;
  readonly tracker = new NoteTracker();

  constructor(private readonly events: readonly TakeEvent[]) {}

  notesAt(t: number): number[] {
    while (this.index < this.events.length && this.events[this.index]!.t <= t) {
      const event = this.events[this.index++]!;
      applyEvent(this.tracker, event, event.t * 1000);
    }
    return this.tracker.getSnapshot().notes;
  }
}

/** Counts the distinct chords in a take, for the takes list. */
export function chordChanges(events: readonly TakeEvent[]): number {
  const tracker = new NoteTracker();
  let count = 0;
  let wasChord = false;
  for (const event of events) {
    applyEvent(tracker, event);
    const isChord = tracker.getSnapshot().notes.length >= 3;
    if (isChord && !wasChord) count++;
    wasChord = isChord;
  }
  return count;
}

/** Picks a timestamp where the take has its richest chord, for video preview thumbnails. */
export function richestMoment(take: Pick<Take, "events" | "duration">): number {
  const tracker = new NoteTracker();
  let bestT = Math.min(take.duration * 0.25, 1);
  let bestCount = 0;
  for (const event of take.events) {
    applyEvent(tracker, event, event.t * 1000);
    const count = tracker.getSnapshot().harmony.length;
    if (count > bestCount && count <= 8) {
      bestCount = count;
      bestT = event.t + 0.05;
    }
  }
  return Math.min(bestT, Math.max(0, take.duration - 0.05));
}

/**
 * Extracts a [start, end] time slice of a take for trimmed video or MIDI export.
 * Notes already sounding at `start` are carried into `t = 0`, and audio offset is shifted by `-start`.
 */
export function sliceTake(take: Take, start: number, end: number): Take {
  const lo = Math.max(0, Math.min(start, take.duration));
  const hi = Math.max(lo + 0.1, Math.min(end, take.duration));
  if (lo <= 0.001 && hi >= take.duration - 0.001) return take;

  const cursor = new TakeCursor(take.events);
  cursor.notesAt(lo);
  const snap = cursor.tracker.getSnapshot();
  const heldSet = new Set(snap.held);
  const events: TakeEvent[] = [];
  if (snap.pedal) events.push({ t: 0, type: "pedal", down: true });
  for (const note of snap.notes) {
    events.push({ t: 0, type: "on", note, velocity: 80 });
    if (!heldSet.has(note)) events.push({ t: 0, type: "off", note });
  }
  for (const event of take.events) {
    if (event.t > lo && event.t <= hi) {
      events.push({ ...event, t: Math.max(0, event.t - lo) });
    }
  }
  return {
    ...take,
    duration: hi - lo,
    events,
    ...(take.audio ? { audio: { ...take.audio, offset: take.audio.offset - lo } } : {}),
  };
}

const PPQ = 480;

function variableLength(value: number): number[] {
  const bytes = [value & 0x7f];
  for (let v = value >> 7; v > 0; v >>= 7) bytes.unshift((v & 0x7f) | 0x80);
  return bytes;
}

const text = (s: string) => [...new TextEncoder().encode(s)];
const u32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];

/**
 * Writes the take as a standard MIDI file (type 0). The tempo is the metronome's when the take
 * was recorded against it, so bars line up in a DAW. Otherwise it's 120 BPM.
 */
export function toMidiFile(take: Pick<Take, "events" | "duration" | "bpm" | "beats" | "number" | "name">): Uint8Array {
  const bpm = take.bpm ?? 120;
  const tick = (t: number) => Math.round((t * PPQ * bpm) / 60);
  const track: number[] = [];
  let last = 0;
  const put = (t: number, bytes: number[]) => {
    const now = tick(t);
    track.push(...variableLength(Math.max(0, now - last)), ...bytes);
    last = Math.max(last, now);
  };

  const name = text(take.name?.trim() || `Mediant take ${take.number}`);
  put(0, [0xff, 0x03, ...variableLength(name.length), ...name]);
  const microseconds = Math.round(60_000_000 / bpm);
  put(0, [0xff, 0x51, 0x03, (microseconds >> 16) & 0xff, (microseconds >> 8) & 0xff, microseconds & 0xff]);
  put(0, [0xff, 0x58, 0x04, take.beats, 2, 24, 8]);

  const down = new Set<number>();
  let pedal = false;
  const allOff = (t: number) => {
    for (const note of down) put(t, [0x80, note, 64]);
    down.clear();
    if (pedal) put(t, [0xb0, 64, 0]);
    pedal = false;
  };
  for (const event of take.events) {
    if (event.type === "on") {
      if (down.has(event.note)) put(event.t, [0x80, event.note, 64]);
      put(event.t, [0x90, event.note, Math.max(1, Math.min(127, event.velocity))]);
      down.add(event.note);
    } else if (event.type === "off" && down.delete(event.note)) {
      put(event.t, [0x80, event.note, 64]);
    } else if (event.type === "pedal" && event.down !== pedal) {
      pedal = event.down;
      put(event.t, [0xb0, 64, pedal ? 127 : 0]);
    } else if (event.type === "clear") {
      allOff(event.t);
    }
  }
  allOff(take.duration);
  put(take.duration, [0xff, 0x2f, 0x00]);

  const header = [...text("MThd"), ...u32(6), 0, 0, 0, 1, (PPQ >> 8) & 0xff, PPQ & 0xff];
  return new Uint8Array([...header, ...text("MTrk"), ...u32(track.length), ...track]);
}
