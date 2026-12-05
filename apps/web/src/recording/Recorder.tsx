import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Meter } from "../audio/Meter.tsx";
import { audioContext } from "../audio/context.ts";
import { releasePacks, type SoundId } from "../audio/piano.ts";
import type { NoteTracker } from "../notes.ts";
import { Segmented } from "../Segmented.tsx";
import type { Settings } from "../settings.ts";
import type { VideoLayout } from "./frame.ts";
import { SYSTEM_AUDIO_ID, useInputLevel, useSystemAudio } from "./audioInput.ts";
import { alignAttachedAudio, useRecorder, type PlaybackRate } from "./recorder.ts";
import { loadAudio, saveAudio, useTakes } from "./store.ts";
import { fileStem, takeLabel, type Take } from "./take.ts";
import { download } from "./files.ts";
import { TakesModal, type ExportJob, type VideoExportChoices } from "./TakesModal.tsx";

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

/** If no sound arrives within this long of the first note, the input is probably not connected. */
const SILENCE_GRACE_MS = 600;
const UNDO_MS = 6000;

const LAYOUT_NAMES: Record<VideoLayout, string> = { landscape: "16:9", portrait: "9:16" };

interface Props {
  tracker: NoteTracker;
  settings: Settings;
  /** Left-hand status strip rendered in the deck row when not in playback mode. */
  statusSlot: ReactNode;
  /** Trailing action (e.g. Clear button) rendered beside Record/Takes when not in playback mode. */
  trailingSlot: ReactNode;
}

/**
 * Owns recording, the centered Takes Library modal, and the live Stage Playback Transport bar.
 * When a take is playing or paused, the deck row transforms into a full-width scrubbable transport.
 */
export function Recorder({ tracker, settings, statusSlot, trailingSlot }: Props) {
  const { takes, add, save, remove } = useTakes();
  const [modalOpen, setModalOpen] = useState(false);
  const [note, setNote] = useState("");
  const [lastId, setLastId] = useState<string>();
  const [job, setJob] = useState<ExportJob>();
  const [audioProblem, setAudioProblem] = useState("");
  const [pendingDelete, setPendingDelete] = useState<{ take: Take; timer: ReturnType<typeof setTimeout> }>();
  const pendingRef = useRef(pendingDelete);
  pendingRef.current = pendingDelete;

  useEffect(() => {
    return () => {
      if (pendingRef.current) {
        clearTimeout(pendingRef.current.timer);
        remove(pendingRef.current.take.id);
      }
    };
  }, [remove]);

  const visibleTakes = pendingDelete ? takes.filter((t) => t.id !== pendingDelete.take.id) : takes;

  const nextNumber = Math.max(0, ...takes.map((t) => t.number)) + 1;
  const recorder = useRecorder(tracker, {
    leadIn: settings.leadIn,
    tail: settings.tail,
    bpm: settings.bpm,
    beats: settings.beats,
    key: settings.key,
    nextNumber,
    audioInput: settings.audioInput,
    audioLabel: settings.audioLabel,
    onTake: (take, audio) => {
      if (audio) void saveAudio(take.id, audio);
      add(take);
      setLastId(take.id);
      const missing = settings.audioInput && !audio;
      setNote(`Take ${take.number} saved · ${clock(take.duration)}${missing ? " · notes only" : ""}`);
      if (missing) setAudioProblem(`Couldn't record from ${settings.audioLabel || "the chosen input"}. Choose it again in Settings.`);
    },
    onEmpty: () => setNote("No notes played, so no take saved"),
    onAudioError: () => setAudioProblem(`Couldn't record from ${settings.audioLabel || "the chosen input"}. Choose it again in Settings.`),
  });
  const { state } = recorder;
  const busy = state.state === "counting" || state.state === "recording";
  const playback = state.state === "playing" ? state : undefined;
  const playingTake = playback ? takes.find((t) => t.id === playback.takeId) : undefined;

  const requestDelete = (take: Take) => {
    if (playback?.takeId === take.id) void recorder.stop();
    if (pendingDelete) {
      clearTimeout(pendingDelete.timer);
      remove(pendingDelete.take.id);
    }
    const timer = setTimeout(() => {
      remove(take.id);
      setPendingDelete(undefined);
    }, UNDO_MS);
    setPendingDelete({ take, timer });
    if (take.id === lastId) setLastId(undefined);
  };

  const undoDelete = () => {
    if (!pendingDelete) return;
    clearTimeout(pendingDelete.timer);
    setPendingDelete(undefined);
  };

  /** Loads and decodes a take's recorded sound, if it has one. */
  const recordingOf = async (take: Take): Promise<AudioBuffer | undefined> => {
    if (!take.audio) return undefined;
    const blob = await loadAudio(take.id);
    return blob ? audioContext().decodeAudioData(await blob.arrayBuffer()) : undefined;
  };

  const playTake = async (take: Take) => recorder.play(take, await recordingOf(take).catch(() => undefined));

  const toggleRecord = () => {
    if (busy) return void recorder.stop();
    setNote("");
    setAudioProblem("");
    setLastId(undefined);
    recorder.record();
  };

  const retake = () => {
    if (lastId) remove(lastId);
    setLastId(undefined);
    setNote("");
    setAudioProblem("");
    recorder.record();
  };

  // Keyboard shortcuts: R records/stops; Space toggles Play/Pause when a take is loaded on stage.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.target instanceof HTMLElement && event.target.closest("input:not([type=checkbox]):not([type=range]), select, textarea")) return;
      if (modalOpen) return;
      if (event.key.toLowerCase() === "r") {
        event.preventDefault();
        toggleRecord();
      } else if (event.key === " " && playback) {
        event.preventDefault();
        if (playback.paused) recorder.resume();
        else recorder.pause();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const exportTake = async (take: Take, choices: VideoExportChoices) => {
    const label = LAYOUT_NAMES[choices.layout];
    setJob({ takeId: take.id, label, progress: 0 });
    try {
      const sound: SoundId = settings.sound || "felt";
      const { exportVideo } = await import("./video.ts");
      const { blob, extension } = await exportVideo(take, choices.layout, {
        sound,
        recording: await recordingOf(take),
        middleC: settings.middleC,
        mark: choices.mark,
        keyLabels: settings.keyLabels,
        symbolStyle: settings.symbolStyle,
        showStaff: choices.showStaff,
        showKeys: choices.showKeys,
        onProgress: (progress) => setJob({ takeId: take.id, label, progress }),
      });
      download(blob, `${fileStem(take)}-${label.replace(":", "x")}.${extension}`);
      setJob(undefined);
    } catch (error) {
      setJob({ takeId: take.id, error: error instanceof Error && error.message ? error.message : "Export failed. Try again." });
    } finally {
      if (!settings.sound) releasePacks();
    }
  };

  const { inputAnalyser } = recorder;
  const system = useSystemAudio();
  const isSystem = settings.audioInput === SYSTEM_AUDIO_ID;
  const inputReady = Boolean(settings.audioInput && (!isSystem || system.connected));
  const idleLevel = useInputLevel(settings.audioInput, settings.monitorInput && state.state === "idle" && inputReady);
  const level = busy ? inputAnalyser : idleLevel;
  const heard = useRef(false);
  const [silent, setSilent] = useState(false);
  useEffect(() => {
    heard.current = false;
    setSilent(false);
    if (!inputAnalyser) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unlisten = tracker.listen((event) => {
      if (event.type !== "on" || timer) return;
      timer = setTimeout(() => setSilent(!heard.current), SILENCE_GRACE_MS);
    });
    return () => {
      unlisten();
      clearTimeout(timer);
    };
  }, [inputAnalyser, tracker]);

  const status =
    silent && busy
      ? `No sound from ${settings.audioLabel || "the input"}`
      : state.state === "counting"
        ? `Count-in ${state.beatsLeft}`
        : state.state === "recording"
          ? clock(state.seconds)
          : state.state === "saving"
            ? "Saving take"
            : note;

  const showMeter = Boolean(inputReady && (busy ? !silent : settings.monitorInput));

  const attachAudio = async (take: Take, file: File) => {
    const meta = await alignAttachedAudio(file, take.events, file.name);
    await saveAudio(take.id, file);
    save({ ...take, audio: meta });
  };

  const removeAudio = (take: Take) => {
    const { audio: _, ...rest } = take;
    save(rest);
  };

  return (
    <>
      {playback && playingTake ? (
        <div className="deck-row is-playback">
          <div className="playback-left">
            <button
              type="button"
              className="button playback-play"
              aria-label={playback.paused ? "Play take" : "Pause take"}
              title={playback.paused ? "Play (Space)" : "Pause (Space)"}
              onClick={() => (playback.paused ? recorder.resume() : recorder.pause())}
            >
              {playback.paused ? (
                <svg viewBox="0 0 14 14" aria-hidden="true">
                  <path d="M3.5 2.2 11.5 7 3.5 11.8z" fill="currentColor" stroke="none" />
                </svg>
              ) : (
                <svg viewBox="0 0 14 14" aria-hidden="true">
                  <rect x="3" y="2.5" width="3" height="9" rx="1" fill="currentColor" stroke="none" />
                  <rect x="8" y="2.5" width="3" height="9" rx="1" fill="currentColor" stroke="none" />
                </svg>
              )}
            </button>
            <button
              type="button"
              className="playback-title"
              title="Open Takes library"
              onClick={() => setModalOpen(true)}
            >
              {takeLabel(playingTake)}
            </button>
          </div>

          <div className="playback-scrub">
            <span className="playback-time">{clock(playback.position)}</span>
            <input
              type="range"
              className="slider playback-slider"
              aria-label="Seek take"
              min={0}
              max={playback.duration}
              step={0.05}
              value={playback.position}
              style={{ "--fill": `${playback.duration > 0 ? (playback.position / playback.duration) * 100 : 0}%` } as CSSProperties}
              onChange={(e) => recorder.seek(Number(e.target.value))}
            />
            <span className="playback-time is-total">{clock(playback.duration)}</span>
          </div>

          <div className="playback-right">
            <Segmented
              label="Playback speed"
              value={String(playback.rate)}
              options={[
                ["0.5", "0.5×"],
                ["0.75", "0.75×"],
                ["1", "1×"],
              ]}
              onChange={(v) => recorder.setRate(Number(v) as PlaybackRate)}
            />
            <button
              type="button"
              className="icon-button playback-close"
              aria-label="Exit playback"
              title="Exit playback"
              onClick={() => void recorder.stop()}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M4 4l8 8M12 4l-8 8" />
              </svg>
            </button>
          </div>
        </div>
      ) : (
        <div className="deck-row">
          <div className="deck-group">{statusSlot}</div>
          <div className="deck-group">
            <div className="recorder">
              <span className={`record-status${busy ? " is-live" : ""}${silent && busy ? " is-warning" : ""}`} aria-live="polite">
                {showMeter && (
                  <span className="deck-meter" title={settings.audioLabel || "Audio input"}>
                    <span className="label">In</span>
                    <Meter analyser={level} dots={8} label={`${settings.audioLabel} level`} onSignal={() => (heard.current = true)} />
                  </span>
                )}
                <span className="record-status-text">{status}</span>
              </span>
              <button
                type="button"
                className="button retake"
                onClick={retake}
                hidden={!lastId || busy}
                title="Delete the last take and record again"
              >
                Retake
              </button>
              <button type="button" className={`button record${busy ? " is-live" : ""}`} onClick={toggleRecord} title="Record (R)">
                <span className={busy ? "stop-icon" : "record-icon"} aria-hidden="true" />
                {busy ? "Stop" : "Record"}
              </button>
              <button type="button" className="button takes-button" onClick={() => setModalOpen(true)}>
                Takes <span className="takes-count">{visibleTakes.length}</span>
              </button>
            </div>
            {trailingSlot}
          </div>
        </div>
      )}

      <TakesModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        takes={visibleTakes}
        settings={settings}
        playingTakeId={playback?.takeId}
        busy={busy}
        job={job}
        audioProblem={audioProblem}
        pendingDelete={pendingDelete?.take}
        onUndoDelete={undoDelete}
        onPlay={(take) => void playTake(take)}
        onRename={(take, name) => {
          const { name: _, ...rest } = take;
          save(name ? { ...rest, name } : rest);
        }}
        onDelete={requestDelete}
        onExportVideo={(take, choices) => void exportTake(take, choices)}
        onAttachAudio={attachAudio}
        onRemoveAudio={removeAudio}
      />
    </>
  );
}
