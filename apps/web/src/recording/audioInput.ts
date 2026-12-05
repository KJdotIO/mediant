import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { audioContext } from "../audio/context.ts";

/** Sentinel deviceId for session-armed system audio captured via getDisplayMedia. */
export const SYSTEM_AUDIO_ID = "__system__";

export interface AudioInput {
  deviceId: string;
  label: string;
}

/**
 * The audio inputs the browser can record from, such as BlackHole or an audio interface.
 * Browsers hide input names until the page has asked for permission once.
 */
export function useAudioInputs() {
  const [inputs, setInputs] = useState<AudioInput[]>([]);
  const [named, setNamed] = useState(false);

  const refresh = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    const devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "audioinput");
    setNamed(devices.some((d) => d.label));
    setInputs(
      devices
        .filter((d) => d.deviceId && d.deviceId !== "default" && d.deviceId !== "communications")
        .map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Input ${i + 1}` })),
    );
  }, []);

  useEffect(() => {
    void refresh();
    navigator.mediaDevices?.addEventListener("devicechange", refresh);
    return () => navigator.mediaDevices?.removeEventListener("devicechange", refresh);
  }, [refresh]);

  const allow = useCallback(async () => {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    for (const track of stream.getTracks()) track.stop();
    await refresh();
  }, [refresh]);

  return { inputs, named, allow };
}

/* Session-armed system audio (getDisplayMedia with systemAudio: "include"). */

let systemRaw: MediaStream | null = null;
let systemAudioOnly: MediaStream | null = null;
const systemListeners = new Set<() => void>();
const notifySystem = () => systemListeners.forEach((fn) => fn());
const subscribeSystem = (fn: () => void) => {
  systemListeners.add(fn);
  return () => systemListeners.delete(fn);
};
const isSystemConnected = () => Boolean(systemAudioOnly && systemAudioOnly.getAudioTracks().some((t) => t.readyState === "live"));

export function disconnectSystemAudio() {
  if (systemRaw) {
    for (const track of systemRaw.getTracks()) track.stop();
  }
  systemRaw = null;
  systemAudioOnly = null;
  notifySystem();
}

export async function connectSystemAudio(): Promise<void> {
  if (!navigator.mediaDevices?.getDisplayMedia) {
    throw new Error("System audio capture isn't supported in this browser. Try Chrome or Edge.");
  }
  disconnectSystemAudio();
  const options = {
    video: true,
    audio: {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    },
    systemAudio: "include",
    suppressLocalAudioPlayback: false,
  } as DisplayMediaStreamOptions;
  const stream = await navigator.mediaDevices.getDisplayMedia(options);
  const audioTracks = stream.getAudioTracks();
  if (audioTracks.length === 0) {
    for (const track of stream.getTracks()) track.stop();
    throw new Error('No audio was shared. Tick "Also share system audio" in the picker and try again.');
  }
  systemRaw = stream;
  systemAudioOnly = new MediaStream(audioTracks);
  for (const track of stream.getTracks()) {
    track.addEventListener("ended", () => {
      if (systemRaw === stream) disconnectSystemAudio();
    });
  }
  notifySystem();
}

export function useSystemAudio() {
  const connected = useSyncExternalStore(subscribeSystem, isSystemConnected);
  const [error, setError] = useState("");
  const connect = useCallback(async () => {
    setError("");
    try {
      await connectSystemAudio();
      return true;
    } catch (err) {
      if (err instanceof DOMException && err.name === "NotAllowedError") return false;
      setError(err instanceof Error ? err.message : "Couldn't connect system audio.");
      return false;
    }
  }, []);
  const disconnect = useCallback(() => {
    setError("");
    disconnectSystemAudio();
  }, []);
  return { connected, error, connect, disconnect };
}

export interface Capture {
  /** When the first recorded sample was captured, as a performance.now() time. */
  started: Promise<number>;
  /** Reads the input's level while it records, for the meter. */
  analyser: AnalyserNode;
  stop: () => Promise<Blob>;
}

/** A stream tests can hand in instead of a real device, in dev builds only. */
const fakeInput = () => (import.meta.env.DEV ? (window as { mediantFakeInput?: MediaStream }).mediantFakeInput : undefined);

/**
 * Opens an input exactly as it arrives: echo cancellation, noise suppression and automatic gain
 * are off, because they would change the sound of an instrument.
 */
async function openInput(deviceId: string): Promise<MediaStream> {
  if (deviceId === SYSTEM_AUDIO_ID) {
    if (isSystemConnected() && systemAudioOnly) return systemAudioOnly;
    throw new Error("System audio isn't connected.");
  }
  return (
    fakeInput() ??
    navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: { exact: deviceId },
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: 2,
        sampleRate: 48000,
      },
    })
  );
}

const closeInput = (stream: MediaStream) => {
  if (stream === systemAudioOnly || stream === fakeInput()) return;
  for (const track of stream.getTracks()) track.stop();
};

/** An analyser fed by the stream. It doesn't play the input, it only measures it. */
function analyse(stream: MediaStream): { analyser: AnalyserNode; disconnect: () => void } {
  const ctx = audioContext();
  const source = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  source.connect(analyser);
  return { analyser, disconnect: () => source.disconnect() };
}

/**
 * Listens to an input only to show its level. For system audio, reuses the armed session stream
 * so the meter updates live as soon as you connect.
 */
export function useInputLevel(deviceId: string, active: boolean): AnalyserNode | undefined {
  const [analyser, setAnalyser] = useState<AnalyserNode>();
  const systemLive = useSyncExternalStore(subscribeSystem, isSystemConnected);
  useEffect(() => {
    if (!active || !deviceId) return;
    if (deviceId === SYSTEM_AUDIO_ID && !systemLive) return;
    let cancelled = false;
    let cleanup = () => {};
    openInput(deviceId)
      .then((stream) => {
        if (cancelled) return closeInput(stream);
        const meter = analyse(stream);
        setAnalyser(meter.analyser);
        cleanup = () => {
          meter.disconnect();
          closeInput(stream);
        };
      })
      .catch(() => setAnalyser(undefined));
    return () => {
      cancelled = true;
      cleanup();
      setAnalyser(undefined);
    };
  }, [deviceId, active, systemLive]);
  return analyser;
}

/** Records an input, and measures it for the meter while it records. */
export async function startCapture(deviceId: string): Promise<Capture> {
  const stream = await openInput(deviceId);
  const meter = analyse(stream);
  const type = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((t) => MediaRecorder.isTypeSupported(t));
  const recorder = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), audioBitsPerSecond: 192_000 });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (event) => event.data.size && chunks.push(event.data);
  const started = new Promise<number>((resolve) => recorder.addEventListener("start", () => resolve(performance.now()), { once: true }));
  recorder.start(1000);
  return {
    started,
    analyser: meter.analyser,
    stop: () =>
      new Promise((resolve) => {
        recorder.addEventListener(
          "stop",
          () => {
            meter.disconnect();
            closeInput(stream);
            resolve(new Blob(chunks, { type: recorder.mimeType }));
          },
          { once: true },
        );
        recorder.stop();
      }),
  };
}
