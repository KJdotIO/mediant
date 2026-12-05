import { useCallback, useEffect, useRef, useState } from "react";
import { audioContext } from "../audio/context.ts";
import { runningMetronome } from "../audio/metronome.ts";
import { muteLivePiano } from "../audio/piano.ts";
import type { NoteTracker } from "../notes.ts";
import { findLag, onsetTimes } from "./align.ts";
import { startCapture, type Capture } from "./audioInput.ts";
import { applyEvent, TakeCursor, trimTake, type Take, type TakeAudio, type TakeEvent } from "./take.ts";

export type PlaybackRate = 0.5 | 0.75 | 1;

export type RecorderState =
  | { state: "idle" }
  | { state: "counting"; beatsLeft: number }
  /** Whole seconds, as the clock shows them. */
  | { state: "recording"; seconds: number }
  | { state: "saving" }
  | {
      state: "playing";
      takeId: string;
      position: number;
      duration: number;
      paused: boolean;
      rate: PlaybackRate;
      loop: readonly [number, number] | null;
    };

interface Options {
  leadIn: number;
  tail: number;
  bpm: number;
  beats: number;
  key: string;
  nextNumber: number;
  /** The audio input to record alongside the notes, or "" for notes only. */
  audioInput: string;
  audioLabel: string;
  onTake: (take: Take, audio?: Blob) => void;
  onEmpty: () => void;
  onAudioError: () => void;
}

const now = () => performance.now();

/** Whether two states show the same thing, so the UI only redraws when something visible changes. */
function sameState(a: RecorderState, b: RecorderState): boolean {
  if (a.state !== b.state) return false;
  if (a.state === "playing" && b.state === "playing") {
    return (
      a.takeId === b.takeId &&
      a.position === b.position &&
      a.duration === b.duration &&
      a.paused === b.paused &&
      a.rate === b.rate &&
      a.loop?.[0] === b.loop?.[0] &&
      a.loop?.[1] === b.loop?.[1]
    );
  }
  const from: Record<string, unknown> = a;
  return Object.entries(b).every(([key, value]) => from[key] === value);
}

/** Mixes a recording to one channel for finding note attacks. */
function mono(buffer: AudioBuffer): Float32Array {
  const out = new Float32Array(buffer.length);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < out.length; i++) out[i]! += data[i]! / buffer.numberOfChannels;
  }
  return out;
}

/**
 * Lines the recorded sound up with the notes. The browser hears your DAW a little after the
 * keyboard, so the delay is measured from the note attacks in the recording.
 */
async function alignAudio(blob: Blob, events: TakeEvent[], audioStart: number, shift: number, source: string): Promise<TakeAudio> {
  const buffer = await audioContext().decodeAudioData(await blob.arrayBuffer());
  const found = findLag(mono(buffer), buffer.sampleRate, onsetTimes(events).map((t) => t - audioStart));
  return { offset: audioStart - (found?.lag ?? 0) - shift, aligned: !!found, source };
}

/** Aligns an attached DAW bounce (.wav, .mp3, .m4a) to a saved take's MIDI events. */
export async function alignAttachedAudio(file: Blob, events: TakeEvent[], source: string): Promise<TakeAudio> {
  const buffer = await audioContext().decodeAudioData(await file.arrayBuffer());
  const found = findLag(mono(buffer), buffer.sampleRate, onsetTimes(events));
  return { offset: -(found?.lag ?? 0), aligned: !!found, source };
}

/** Silently sets the live tracker to the exact sounding state of `take` at timestamp `t` (seconds). */
function syncTrackerAt(tracker: NoteTracker, take: Take, t: number, muteAfter: boolean): number {
  const cursor = new TakeCursor(take.events);
  cursor.notesAt(t);
  const snap = cursor.tracker.getSnapshot();
  muteLivePiano(true);
  tracker.clear();
  if (snap.pedal) tracker.setPedal(true);
  const heldSet = new Set(snap.held);
  for (const n of snap.notes) {
    tracker.noteOn(n, 80);
    if (!heldSet.has(n)) tracker.noteOff(n);
  }
  muteLivePiano(muteAfter);
  let nextIndex = 0;
  while (nextIndex < take.events.length && take.events[nextIndex]!.t <= t) nextIndex++;
  return nextIndex;
}

interface PlaybackController {
  pause: () => void;
  resume: () => void;
  seek: (t: number) => void;
  setRate: (rate: PlaybackRate) => void;
  setLoop: (range: readonly [number, number] | null) => void;
  stop: () => void;
}

/**
 * Records what you play into a take, and plays takes back through the tracker with
 * pause, scrubbing (live visual sync while paused), and speed control (0.5x, 0.75x, 1x).
 */
export function useRecorder(tracker: NoteTracker, options: Options) {
  const [state, setState] = useState<RecorderState>({ state: "idle" });
  const [inputAnalyser, setInputAnalyser] = useState<AnalyserNode>();
  const latest = useRef(options);
  latest.current = options;
  const session = useRef<{ stop: () => Promise<void> | void; playback?: PlaybackController } | undefined>(undefined);
  const show = useCallback((next: RecorderState) => setState((current) => (sameState(current, next) ? current : next)), []);

  const end = useCallback(async () => {
    const current = session.current;
    session.current = undefined;
    await current?.stop();
    setState({ state: "idle" });
  }, []);

  const record = useCallback(() => {
    void session.current?.stop();
    const { bpm, beats, audioInput } = latest.current;
    const capture: Promise<Capture | undefined> = audioInput
      ? startCapture(audioInput).catch(() => {
          latest.current.onAudioError();
          return undefined;
        })
      : Promise.resolve(undefined);
    void capture.then((c) => c && setInputAnalyser(c.analyser));
    const metronome = runningMetronome();
    const zero = metronome ? metronome.restart() : now();
    const countInEnds = metronome ? zero + (beats * 60_000) / bpm : zero;
    const events: TakeEvent[] = [];
    const unlisten = tracker.listen((event, at) => events.push({ ...event, t: Math.max(0, (at - zero) / 1000) }));

    const timer = setInterval(() => {
      const time = now();
      if (time < countInEnds) {
        show({ state: "counting", beatsLeft: Math.min(beats, Math.ceil((countInEnds - time) / (60_000 / bpm))) });
      } else {
        show({ state: "recording", seconds: Math.floor((time - countInEnds) / 1000) });
      }
    }, 50);

    session.current = {
      stop: async () => {
        clearInterval(timer);
        unlisten();
        setInputAnalyser(undefined);
        const stoppedAt = (now() - zero) / 1000;
        const { leadIn, tail, key, nextNumber, audioLabel, onTake, onEmpty } = latest.current;
        const recording = await capture;
        const grid = metronome ? { bar: (beats * 60) / bpm, beat: 60 / bpm } : undefined;
        const trimmed = trimTake(events, stoppedAt, { leadIn, tail, grid });
        if (!trimmed) {
          await recording?.stop();
          return onEmpty();
        }
        setState({ state: "saving" });
        let audio: { blob: Blob; meta: TakeAudio } | undefined;
        if (recording) {
          const blob = await recording.stop();
          const audioStart = ((await recording.started) - zero) / 1000;
          const meta = await alignAudio(blob, events, audioStart, trimmed.shift, audioLabel).catch(() => undefined);
          if (meta) audio = { blob, meta };
        }
        onTake(
          {
            id: crypto.randomUUID(),
            number: nextNumber,
            createdAt: Date.now(),
            duration: trimmed.duration,
            events: trimmed.events,
            bpm: metronome ? bpm : null,
            beats,
            key,
            ...(audio ? { audio: audio.meta } : {}),
          },
          audio?.blob,
        );
      },
    };
    setState(metronome ? { state: "counting", beatsLeft: beats } : { state: "recording", seconds: 0 });
  }, [tracker, show]);

  const play = useCallback(
    (take: Take, sound?: AudioBuffer) => {
      void session.current?.stop();
      tracker.clear();

      let paused = false;
      let rate: PlaybackRate = 1;
      let loop: readonly [number, number] | null = null;
      let basePos = 0;
      let startedAt = now();
      let index = 0;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let source: AudioBufferSourceNode | undefined;
      let stopped = false;

      const currentPos = () => {
        if (paused) return basePos;
        return Math.min(take.duration, basePos + ((now() - startedAt) / 1000) * rate);
      };

      const stopAudio = () => {
        if (!source) return;
        try {
          source.stop();
        } catch {
          /* already ended */
        }
        source = undefined;
      };

      const startAudioFrom = (pos: number) => {
        stopAudio();
        if (!sound || !take.audio) return;
        const ctx = audioContext();
        const audioOffset = pos - take.audio.offset;
        if (audioOffset >= sound.duration) return;
        const node = ctx.createBufferSource();
        node.buffer = sound;
        node.playbackRate.value = rate;
        node.connect(ctx.destination);
        const lead = 0.04;
        if (audioOffset >= 0) {
          node.start(ctx.currentTime + lead, audioOffset);
        } else {
          node.start(ctx.currentTime + lead + -audioOffset / rate, 0);
        }
        source = node;
      };

      const emit = (pos: number) => {
        show({
          state: "playing",
          takeId: take.id,
          position: Math.round(pos * 20) / 20,
          duration: take.duration,
          paused,
          rate,
          loop,
        });
      };

      const tick = () => {
        if (stopped || paused) return;
        const t = currentPos();
        if (loop && t >= loop[1]) {
          startFrom(loop[0]);
          return;
        }
        while (index < take.events.length && take.events[index]!.t <= t) {
          applyEvent(tracker, take.events[index++]!);
        }
        if (t >= take.duration) {
          if (loop) {
            startFrom(loop[0]);
            return;
          }
          paused = true;
          basePos = take.duration;
          stopAudio();
          tracker.clear();
          emit(take.duration);
          return;
        }
        emit(t);
        timer = setTimeout(tick, 16);
      };

      const startFrom = (pos: number) => {
        clearTimeout(timer);
        basePos = Math.max(0, Math.min(take.duration, pos));
        paused = false;
        index = syncTrackerAt(tracker, take, basePos, !!sound);
        startAudioFrom(basePos);
        startedAt = now() + (source ? 40 : 0);
        emit(basePos);
        timer = setTimeout(tick, 16);
      };

      const controller: PlaybackController = {
        pause: () => {
          if (stopped || paused) return;
          basePos = currentPos();
          paused = true;
          clearTimeout(timer);
          stopAudio();
          emit(basePos);
        },
        resume: () => {
          if (stopped || !paused) return;
          const restartAt = loop ? loop[0] : 0;
          const endAt = loop ? loop[1] : take.duration;
          startFrom(basePos >= endAt - 0.05 || (loop && basePos < loop[0]) ? restartAt : basePos);
        },
        seek: (target: number) => {
          if (stopped) return;
          const clamped = Math.max(0, Math.min(take.duration, target));
          if (paused) {
            basePos = clamped;
            index = syncTrackerAt(tracker, take, basePos, !!sound);
            emit(basePos);
          } else {
            startFrom(clamped);
          }
        },
        setRate: (nextRate: PlaybackRate) => {
          if (stopped || nextRate === rate) return;
          const pos = currentPos();
          rate = nextRate;
          if (paused) {
            basePos = pos;
            emit(basePos);
          } else {
            startFrom(pos);
          }
        },
        setLoop: (range: readonly [number, number] | null) => {
          if (stopped) return;
          if (!range) {
            loop = null;
            emit(currentPos());
            return;
          }
          const lo = Math.max(0, Math.min(range[0], take.duration - 0.25));
          const hi = Math.max(lo + 0.25, Math.min(range[1], take.duration));
          loop = [Math.round(lo * 20) / 20, Math.round(hi * 20) / 20];
          const pos = currentPos();
          if (!paused && (pos < loop[0] || pos >= loop[1])) {
            startFrom(loop[0]);
          } else {
            emit(pos);
          }
        },
        stop: () => {
          stopped = true;
          clearTimeout(timer);
          stopAudio();
          tracker.clear();
          muteLivePiano(false);
        },
      };

      session.current = { stop: controller.stop, playback: controller };
      startFrom(0);
    },
    [tracker, show],
  );

  const pause = useCallback(() => session.current?.playback?.pause(), []);
  const resume = useCallback(() => session.current?.playback?.resume(), []);
  const seek = useCallback((t: number) => session.current?.playback?.seek(t), []);
  const setRate = useCallback((r: PlaybackRate) => session.current?.playback?.setRate(r), []);
  const setLoop = useCallback((range: readonly [number, number] | null) => session.current?.playback?.setLoop(range), []);

  useEffect(() => () => void session.current?.stop(), []);

  return { state, record, stop: end, play, pause, resume, seek, setRate, setLoop, inputAnalyser };
}
