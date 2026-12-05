import type { Take, TakeEvent } from "./take.ts";

interface RawMidiEvent {
  tick: number;
  order: number;
  kind: "on" | "off" | "pedal" | "tempo" | "timesig";
  a: number;
  b: number;
}

function readVarLen(bytes: Uint8Array, pos: { i: number }): number {
  let value = 0;
  for (let n = 0; n < 4 && pos.i < bytes.length; n++) {
    const byte = bytes[pos.i++]!;
    value = (value << 7) | (byte & 0x7f);
    if ((byte & 0x80) === 0) break;
  }
  return value;
}

const u16 = (bytes: Uint8Array, i: number) => (bytes[i]! << 8) | bytes[i + 1]!;
const u32 = (bytes: Uint8Array, i: number) => ((bytes[i]! << 24) | (bytes[i + 1]! << 16) | (bytes[i + 2]! << 8) | bytes[i + 3]!) >>> 0;
const ascii = (bytes: Uint8Array, start: number, len: number) => new TextDecoder().decode(bytes.subarray(start, start + len));

/**
 * Parses a Standard MIDI File (type 0 or type 1) into a Mediant Take.
 * Supports multi-track files, tempo maps, running status, note on/off, and sustain pedal (CC64).
 */
export function parseMidiFile(data: ArrayBuffer | Uint8Array, options: { filename?: string; number: number }): Take {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes.length < 14 || ascii(bytes, 0, 4) !== "MThd") {
    throw new Error("That doesn't look like a standard MIDI file.");
  }
  const headerLen = u32(bytes, 4);
  const trackCount = u16(bytes, 10);
  const division = u16(bytes, 12);
  if (division & 0x8000) {
    throw new Error("SMPTE timecode MIDI files aren't supported.");
  }
  const ppq = division || 480;

  const raw: RawMidiEvent[] = [];
  let order = 0;
  let offset = 8 + headerLen;
  let trackName = "";

  for (let t = 0; t < trackCount && offset + 8 <= bytes.length; t++) {
    const chunkId = ascii(bytes, offset, 4);
    const chunkLen = u32(bytes, offset + 4);
    offset += 8;
    const end = Math.min(bytes.length, offset + chunkLen);
    if (chunkId !== "MTrk") {
      offset = end;
      continue;
    }

    const pos = { i: offset };
    let tick = 0;
    let runningStatus = 0;

    while (pos.i < end) {
      tick += readVarLen(bytes, pos);
      if (pos.i >= end) break;

      let status = bytes[pos.i]!;
      if (status < 0x80) {
        status = runningStatus;
      } else {
        pos.i++;
        if (status < 0xf0) runningStatus = status;
      }

      if (status === 0xff) {
        const metaType = bytes[pos.i++] ?? 0;
        const len = readVarLen(bytes, pos);
        if (metaType === 0x51 && len === 3 && pos.i + 3 <= end) {
          const usPerQuarter = (bytes[pos.i]! << 16) | (bytes[pos.i + 1]! << 8) | bytes[pos.i + 2]!;
          if (usPerQuarter > 0) raw.push({ tick, order: order++, kind: "tempo", a: usPerQuarter, b: 0 });
        } else if (metaType === 0x58 && len >= 2 && pos.i + 2 <= end) {
          raw.push({ tick, order: order++, kind: "timesig", a: bytes[pos.i]!, b: 1 << bytes[pos.i + 1]! });
        } else if (metaType === 0x03 && len > 0 && !trackName && pos.i + len <= end) {
          trackName = ascii(bytes, pos.i, len).trim();
        }
        pos.i += len;
      } else if (status === 0xf0 || status === 0xf7) {
        const len = readVarLen(bytes, pos);
        pos.i += len;
      } else {
        const type = status & 0xf0;
        if (type === 0xc0 || type === 0xd0) {
          pos.i += 1;
        } else if (type === 0x80 || type === 0x90 || type === 0xa0 || type === 0xb0 || type === 0xe0) {
          const d1 = bytes[pos.i++] ?? 0;
          const d2 = bytes[pos.i++] ?? 0;
          if (type === 0x90 && d2 > 0) {
            raw.push({ tick, order: order++, kind: "on", a: d1, b: d2 });
          } else if (type === 0x80 || (type === 0x90 && d2 === 0)) {
            raw.push({ tick, order: order++, kind: "off", a: d1, b: 0 });
          } else if (type === 0xb0 && d1 === 64) {
            raw.push({ tick, order: order++, kind: "pedal", a: d2 >= 64 ? 1 : 0, b: 0 });
          }
        }
      }
    }
    offset = end;
  }

  raw.sort((a, b) => a.tick - b.tick || a.order - b.order);

  // Convert ticks to seconds using the tempo map (default 120 BPM = 500,000 us/quarter).
  let usPerQuarter = 500_000;
  let lastTick = 0;
  let seconds = 0;
  let firstBpm: number | null = null;
  let beats = 4;
  const events: TakeEvent[] = [];

  for (const ev of raw) {
    if (ev.tick > lastTick) {
      seconds += ((ev.tick - lastTick) * usPerQuarter) / (ppq * 1_000_000);
      lastTick = ev.tick;
    }
    if (ev.kind === "tempo") {
      usPerQuarter = ev.a;
      if (firstBpm === null) firstBpm = Math.round(60_000_000 / usPerQuarter);
    } else if (ev.kind === "timesig") {
      if ([2, 3, 4, 6].includes(ev.a)) beats = ev.a;
    } else if (ev.kind === "on") {
      events.push({ t: seconds, type: "on", note: ev.a, velocity: ev.b });
    } else if (ev.kind === "off") {
      events.push({ t: seconds, type: "off", note: ev.a });
    } else if (ev.kind === "pedal") {
      events.push({ t: seconds, type: "pedal", down: ev.a === 1 });
    }
  }

  if (!events.some((e) => e.type === "on")) {
    throw new Error("No notes found in that MIDI file.");
  }

  const cleanFileName = options.filename?.replace(/\.(midi?|smf)$/i, "").trim();
  const name = cleanFileName || trackName || undefined;
  const lastEventT = events.at(-1)?.t ?? 0;

  return {
    id: crypto.randomUUID(),
    number: options.number,
    ...(name ? { name } : {}),
    createdAt: Date.now(),
    duration: Math.max(0.5, lastEventT + 0.5),
    events,
    bpm: firstBpm,
    beats,
    key: "",
  };
}
