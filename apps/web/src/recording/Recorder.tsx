import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Meter } from "../audio/Meter.tsx";
import { audioContext } from "../audio/context.ts";
import { releasePacks, type SoundId } from "../audio/piano.ts";
import type { NoteTracker } from "../notes.ts";
import { Segmented } from "../Segmented.tsx";
import type { Settings } from "../settings.ts";
import type { VideoLayout } from "./frame.ts";
import { SYSTEM_AUDIO_ID, useInputLevel, useSystemAudio } from "./audioInput.ts";
import { parseMidiFile } from "./midiImport.ts";
import { alignAttachedAudio, useRecorder, type PlaybackRate } from "./recorder.ts";
import { loadAudio, saveAudio, useTakes } from "./store.ts";
import { fileStem, sliceTake, takeLabel, type Take } from "./take.ts";
import { download } from "./files.ts";
import { TakesModal, type ExportJob, type VideoExportChoices } from "./TakesModal.tsx";

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

/** If no sound arrives within this long of the first note, the input is probably not connected. */
const SILENCE_GRACE_MS = 600;
const UNDO_MS = 6000;

const LAYOUT_NAMES: Record<VideoLayout, string> = { landscape: "16:9", portrait: "9:16" };
const isMidiFile = (file: File) => /\.(midi?|smf)$/i.test(file.name) || file.type === "audio/midi" || file.type === "audio/x-midi";

interface Props {
  tracker: NoteTracker;
  settings: Settings;
  /** Left-hand status strip rendered in the deck row when not in playback mode. */
  statusSlot: ReactNode;
  /** Trailing action (e.g. Clear button) rendered beside Record/Takes when not in playback mode. */
  trailingSlot: ReactNode;
}

/**
 * Owns recording, MIDI import, the centered Takes Library modal, and the live Stage Playback
 * Transport bar (with pause, scrubbing, A/B looping, and playback speed).
 */
export function Recorder({ tracker, settings, statusSlot, trailingSlot }: Props) {
  const { takes, add, save, remove } = useTakes();
  const [modalOpen, setModalOpen] = useState(false);
  const [selectTakeId, setSelectTakeId] = useState<string>();
  const [windowDrop, setWindowDrop] = useState(false);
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

  const importMidi = async (file: File): Promise<string | undefined> => {
    const buffer = await file.arrayBuffer();
    const take = parseMidiFile(buffer, { filename: file.name, number: nextNumber });
    add(take);
    setNote(`Imported ${takeLabel(take)}`);
    return take.id;
  };

  // Drag-and-drop any .mid file anywhere on the window to import it as a take.
  useEffect(() => {
    let depth = 0;
    const onEnter = (e: DragEvent) => {
      if (modalOpen || !e.dataTransfer?.types.includes("Files")) return;
      depth++;
      setWindowDrop(true);
    };
    const onOver = (e: DragEvent) => {
      if (modalOpen || !e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();
    };
    const onLeave = () => {
      depth = Math.max(0, depth - 1);
      if (depth === 0) setWindowDrop(false);
    };
    const onDrop = (e: DragEvent) => {
      if (modalOpen) return;
      depth = 0;
      setWindowDrop(false);
      const file = e.dataTransfer?.files[0];
      if (!file || !isMidiFile(file)) return;
      e.preventDefault();
      void importMidi(file)
        .then((id) => {
          if (id) {
            setSelectTakeId(id);
            setModalOpen(true);
          }
        })
        .catch((err) => setNote(err instanceof Error ? err.message : "Couldn't import MIDI file"));
    };
    window.addEventListener("dragenter", onEnter);
    window.addEventListener("dragover", onOver);
    window.addEventListener("dragleave", onLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragenter", onEnter);
      window.removeEventListener("dragover", onOver);
      window.removeEventListener("dragleave", onLeave);
      window.removeEventListener("drop", onDrop);
    };
  });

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

  const toggleLoop = () => {
    if (!playback) return;
    if (playback.loop) {
      recorder.setLoop(null);
      return;
    }
    const start = playback.position >= playback.duration - 1 ? 0 : playback.position;
    const end = Math.min(playback.duration, start + Math.min(16, Math.max(4, playback.duration * 0.25)));
    recorder.setLoop([start, end]);
  };

  // Keyboard shortcuts: R records/stops; Space plays/pauses; L toggles loop; [ / ] stamp loop In / Out.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.target instanceof HTMLElement && event.target.closest("input:not([type=checkbox]):not([type=range]), select, textarea")) return;
      if (modalOpen) return;
      const lower = event.key.toLowerCase();
      if (lower === "r") {
        event.preventDefault();
        toggleRecord();
      } else if (playback && event.key === " ") {
        event.preventDefault();
        if (playback.paused) recorder.resume();
        else recorder.pause();
      } else if (playback && lower === "l") {
        event.preventDefault();
        toggleLoop();
      } else if (playback && event.key === "[") {
        event.preventDefault();
        const end = playback.loop ? Math.max(playback.loop[1], playback.position + 0.5) : playback.duration;
        recorder.setLoop([playback.position, Math.min(playback.duration, end)]);
      } else if (playback && event.key === "]") {
        event.preventDefault();
        const start = playback.loop ? Math.min(playback.loop[0], Math.max(0, playback.position - 0.5)) : 0;
        recorder.setLoop([start, Math.max(start + 0.5, playback.position)]);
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
      const target = choices.clip ? sliceTake(take, choices.clip[0], choices.clip[1]) : take;
      const { blob, extension } = await exportVideo(target, choices.layout, {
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
      {windowDrop && (
        <div className="window-drop" aria-hidden="true">
          <div className="window-drop-card">Drop MIDI file to import as a take</div>
        </div>
      )}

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
              onClick={() => {
                setSelectTakeId(playingTake.id);
                setModalOpen(true);
              }}
            >
              {takeLabel(playingTake)}
            </button>
          </div>

          <div className="playback-scrub">
            <span className="playback-time">{clock(playback.position)}</span>
            <div className="playback-track-wrap">
              {playback.loop && (
                <div
                  className="playback-loop-band"
                  style={
                    {
                      "--start": `${(playback.loop[0] / playback.duration) * 100}%`,
                      "--end": `${(playback.loop[1] / playback.duration) * 100}%`,
                    } as CSSProperties
                  }
                />
              )}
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
              {playback.loop && (
                <>
                  <input
                    type="range"
                    className="loop-handle is-in"
                    aria-label="Loop start"
                    min={0}
                    max={playback.duration}
                    step={0.1}
                    value={playback.loop[0]}
                    onChange={(e) => {
                      const v = Math.min(Number(e.target.value), playback.loop![1] - 0.5);
                      recorder.setLoop([Math.max(0, v), playback.loop![1]]);
                    }}
                  />
                  <input
                    type="range"
                    className="loop-handle is-out"
                    aria-label="Loop end"
                    min={0}
                    max={playback.duration}
                    step={0.1}
                    value={playback.loop[1]}
                    onChange={(e) => {
                      const v = Math.max(Number(e.target.value), playback.loop![0] + 0.5);
                      recorder.setLoop([playback.loop![0], Math.min(playback.duration, v)]);
                    }}
                  />
                </>
              )}
            </div>
            <span className="playback-time is-total">{clock(playback.duration)}</span>
          </div>

          <div className="playback-right">
            <button
              type="button"
              className={`button playback-loop-btn${playback.loop ? " is-active" : ""}`}
              aria-pressed={!!playback.loop}
              title={playback.loop ? "Clear loop (L) · [ / ] adjust In / Out" : "Loop phrase (L)"}
              onClick={toggleLoop}
            >
              Loop
            </button>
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
        onClose={() => {
          setModalOpen(false);
          setSelectTakeId(undefined);
        }}
        takes={visibleTakes}
        settings={settings}
        playingTakeId={playback?.takeId}
        activeLoop={playback?.loop}
        initialSelectId={selectTakeId}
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
        onImportMidi={importMidi}
      />
    </>
  );
}
