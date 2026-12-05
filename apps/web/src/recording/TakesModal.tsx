import { formatSymbol } from "@mediant/theory";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Segmented } from "../Segmented.tsx";
import { parseKey, type Settings } from "../settings.ts";
import { download, midiBlob } from "./files.ts";
import { FrameRenderer, LAYOUTS, type VideoLayout } from "./frame.ts";
import { chordChanges, fileStem, richestMoment, sliceTake, takeLabel, type Take } from "./take.ts";

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
const plural = new Intl.PluralRules("en-GB");
const dateFmt = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

export type ExportJob = { takeId: string; label: string; progress: number } | { takeId: string; error: string };

export interface VideoExportChoices {
  layout: VideoLayout;
  showStaff: boolean;
  showKeys: boolean;
  mark: boolean;
  clip?: readonly [number, number] | undefined;
}

interface Props {
  open: boolean;
  onClose: () => void;
  takes: Take[];
  settings: Settings;
  playingTakeId?: string | undefined;
  activeLoop?: readonly [number, number] | null | undefined;
  initialSelectId?: string | undefined;
  busy: boolean;
  job?: ExportJob | undefined;
  audioProblem: string;
  pendingDelete?: Take | undefined;
  onUndoDelete: () => void;
  onPlay: (take: Take) => void;
  onRename: (take: Take, name: string) => void;
  onDelete: (take: Take) => void;
  onExportVideo: (take: Take, choices: VideoExportChoices) => void;
  onAttachAudio: (take: Take, file: File) => Promise<void>;
  onRemoveAudio: (take: Take) => void;
  onImportMidi: (file: File) => Promise<string | undefined>;
}

const isMidiFile = (file: File) => /\.(midi?|smf)$/i.test(file.name) || file.type === "audio/midi" || file.type === "audio/x-midi";

/** Live canvas preview of a take's exported video frame, updated as you edit the title, layout, or layers. */
function VideoPreview({
  take,
  titleDraft,
  choices,
  settings,
}: {
  take: Take;
  titleDraft: string;
  choices: VideoExportChoices;
  settings: Settings;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const moment = useMemo(() => richestMoment(take), [take.id, take.duration]);

  useEffect(() => {
    let cancelled = false;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { width, height } = LAYOUTS[choices.layout];
    const scale = choices.layout === "landscape" ? 0.45 : 0.3;
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);

    const draw = () => {
      if (cancelled || !canvasRef.current) return;
      const ctx = canvasRef.current.getContext("2d");
      if (!ctx) return;
      ctx.save();
      ctx.scale(scale, scale);
      const previewTake: Take = titleDraft.trim() ? { ...take, name: titleDraft.trim() } : { ...take, name: "" };
      const renderer = new FrameRenderer(ctx, choices.layout, previewTake, {
        middleC: settings.middleC,
        mark: choices.mark,
        keyLabels: settings.keyLabels,
        symbolStyle: settings.symbolStyle,
        showStaff: choices.showStaff,
        showKeys: choices.showKeys,
      });
      renderer.draw(moment);
      ctx.restore();
    };

    void Promise.all([
      document.fonts.load('700 40px "Plus Jakarta Sans Variable"'),
      document.fonts.load('800 30px "Archivo Variable"'),
      document.fonts.load("30px Bravura"),
    ]).then(draw);

    return () => {
      cancelled = true;
    };
  }, [
    take,
    titleDraft,
    choices.layout,
    choices.showStaff,
    choices.showKeys,
    choices.mark,
    moment,
    settings.middleC,
    settings.keyLabels,
    settings.symbolStyle,
  ]);

  return (
    <div className={`takes-preview-stage is-${choices.layout}`}>
      <canvas ref={canvasRef} className="takes-preview-canvas" />
    </div>
  );
}

/** Centered studio Takes Library modal matching Settings' matte #171717 aesthetic. */
export function TakesModal({
  open,
  onClose,
  takes,
  settings,
  playingTakeId,
  activeLoop,
  initialSelectId,
  busy,
  job,
  audioProblem,
  pendingDelete,
  onUndoDelete,
  onPlay,
  onRename,
  onDelete,
  onExportVideo,
  onAttachAudio,
  onRemoveAudio,
  onImportMidi,
}: Props) {
  const [selectedId, setSelectedId] = useState<string>();
  const [query, setQuery] = useState("");
  const [layout, setLayout] = useState<VideoLayout>("landscape");
  const [showStaff, setShowStaff] = useState(true);
  const [showKeys, setShowKeys] = useState(true);
  const [showLogo, setShowLogo] = useState(settings.videoMark);
  const [titleDraft, setTitleDraft] = useState("");
  const [clip, setClip] = useState<readonly [number, number]>([0, 0]);
  const [attaching, setAttaching] = useState(false);
  const [attachError, setAttachError] = useState("");
  const [importError, setImportError] = useState("");
  const [dragging, setDragging] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  const audioFileRef = useRef<HTMLInputElement>(null);
  const midiFileRef = useRef<HTMLInputElement>(null);

  useEffect(() => setShowLogo(settings.videoMark), [settings.videoMark]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return takes;
    return takes.filter((t) => takeLabel(t).toLowerCase().includes(q) || (t.key && t.key.toLowerCase().includes(q)));
  }, [takes, query]);

  const selected = useMemo(
    () => filtered.find((t) => t.id === selectedId) ?? takes.find((t) => t.id === selectedId) ?? filtered[0] ?? takes[0],
    [filtered, takes, selectedId],
  );

  useEffect(() => {
    if (initialSelectId) setSelectedId(initialSelectId);
  }, [initialSelectId]);

  useEffect(() => {
    if (selected) {
      setTitleDraft(selected.name ?? "");
      if (playingTakeId === selected.id && activeLoop) {
        setClip(activeLoop);
      } else {
        setClip([0, selected.duration]);
      }
    }
    setAttachError("");
  }, [selected?.id, selected?.name, selected?.duration, playingTakeId, activeLoop]);

  useEffect(() => {
    if (!open) return;
    if (playingTakeId && !initialSelectId) setSelectedId(playingTakeId);
    closeRef.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, onClose, playingTakeId, initialSelectId]);

  const isTrimmed = Boolean(selected && (clip[0] > 0.1 || clip[1] < selected.duration - 0.1));
  const choices = useMemo<VideoExportChoices>(
    () => ({
      layout,
      showStaff,
      showKeys,
      mark: showLogo,
      ...(isTrimmed ? { clip } : {}),
    }),
    [layout, showStaff, showKeys, showLogo, isTrimmed, clip],
  );

  const handleAudioFile = async (file: File) => {
    if (!selected) return;
    setAttachError("");
    setAttaching(true);
    try {
      await onAttachAudio(selected, file);
    } catch (err) {
      setAttachError(err instanceof Error && err.message ? err.message : "Couldn't decode that audio file.");
    } finally {
      setAttaching(false);
    }
  };

  const handleMidiFile = async (file: File) => {
    setImportError("");
    try {
      const id = await onImportMidi(file);
      if (id) setSelectedId(id);
    } catch (err) {
      setImportError(err instanceof Error && err.message ? err.message : "Couldn't import that MIDI file.");
    }
  };

  const handleDrop = (file: File | undefined) => {
    if (!file) return;
    if (isMidiFile(file)) void handleMidiFile(file);
    else if (selected) void handleAudioFile(file);
  };

  const commitTitle = () => {
    if (!selected) return;
    const trimmed = titleDraft.trim();
    setTitleDraft(trimmed);
    if (trimmed !== (selected.name ?? "")) onRename(selected, trimmed);
  };

  const selectedJob = selected && job?.takeId === selected.id ? job : undefined;
  const selectedKey = selected ? parseKey(selected.key) : undefined;
  const selectedChords = useMemo(() => (selected ? chordChanges(selected.events) : 0), [selected]);
  const clipDuration = Math.max(0.5, clip[1] - clip[0]);

  return (
    <>
      <div className="settings-scrim" data-open={open} aria-hidden="true" onClick={onClose} />
      <div
        id="takes-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Takes library"
        className={`takes-modal${dragging ? " is-dragging" : ""}`}
        data-open={open}
        aria-hidden={!open}
        inert={!open}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) setDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          handleDrop(e.dataTransfer.files[0]);
        }}
      >
        <div className="takes-sidebar">
          <div className="takes-sidebar-head">
            <div className="takes-sidebar-title">
              <h2 className="settings-heading">Takes</h2>
              <span className="takes-total">{takes.length}</span>
            </div>
            <button
              type="button"
              className="button button-subtle"
              title="Import a .mid file as a take"
              onClick={() => midiFileRef.current?.click()}
            >
              Import MIDI
            </button>
            <input
              ref={midiFileRef}
              type="file"
              accept=".mid,.midi,audio/midi,audio/x-midi"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void handleMidiFile(file);
              }}
            />
          </div>

          {importError && <p className="takes-warning">{importError}</p>}

          {takes.length >= 6 && (
            <div className="takes-search-wrap">
              <input
                type="search"
                className="takes-search"
                value={query}
                placeholder="Search takes…"
                aria-label="Search takes"
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
          )}

          {audioProblem && <p className="takes-warning">{audioProblem}</p>}

          {pendingDelete && (
            <div className="takes-undo" role="status">
              <span className="takes-undo-text">Deleted {takeLabel(pendingDelete)}</span>
              <button type="button" className="button takes-undo-btn" onClick={onUndoDelete}>
                Undo
              </button>
            </div>
          )}

          {filtered.length === 0 ? (
            <div className="takes-empty">
              <p className="takes-empty-title">{takes.length === 0 ? "No takes yet" : "No matching takes"}</p>
              <p>{takes.length === 0 ? "Press Record (R) or drop a .mid file here." : "Try a different search."}</p>
            </div>
          ) : (
            <ul className="takes-nav-list" role="listbox" aria-label="Recorded takes">
              {filtered.map((take) => {
                const active = selected?.id === take.id;
                const isPlaying = playingTakeId === take.id;
                const chords = chordChanges(take.events);
                const noun = plural.select(chords) === "one" ? "chord" : "chords";
                return (
                  <li key={take.id}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={active}
                      className={`takes-nav-item${active ? " is-selected" : ""}${isPlaying ? " is-playing" : ""}`}
                      onClick={() => setSelectedId(take.id)}
                    >
                      <span className="takes-nav-title">{takeLabel(take)}</span>
                      <span className="takes-nav-meta">
                        <span>{clock(take.duration)}</span>
                        <span>·</span>
                        <span>
                          {chords} {noun}
                        </span>
                        {take.audio && <span className="takes-audio-badge" title={take.audio.source || "Recorded audio"} />}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="takes-detail">
          <div className="takes-detail-head">
            {selected ? (
              <input
                className="takes-detail-title"
                value={titleDraft}
                placeholder={`Take ${selected.number}`}
                maxLength={60}
                aria-label={`Name of take ${selected.number}`}
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={commitTitle}
                onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
              />
            ) : (
              <span className="takes-detail-empty-head">Library</span>
            )}
            <button ref={closeRef} type="button" className="icon-button" onClick={onClose} aria-label="Close takes">
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M4 4l8 8M12 4l-8 8" />
              </svg>
            </button>
          </div>

          {selected ? (
            <div className="takes-detail-body">
              <div className="takes-meta-bar">
                <span>{clock(selected.duration)}</span>
                <span>·</span>
                <span>
                  {selectedChords} {plural.select(selectedChords) === "one" ? "chord" : "chords"}
                </span>
                {selectedKey && (
                  <>
                    <span>·</span>
                    <span>
                      {formatSymbol(selectedKey.tonic)} {selectedKey.mode}
                    </span>
                  </>
                )}
                {selected.bpm && (
                  <>
                    <span>·</span>
                    <span>{selected.bpm} BPM</span>
                  </>
                )}
                <span>·</span>
                <span>{dateFmt.format(selected.createdAt)}</span>
              </div>

              {selected.audio?.source ? (
                <div className="takes-audio-row">
                  <span className="takes-meta-audio">{selected.audio.source}</span>
                  <button
                    type="button"
                    className="takes-audio-link"
                    disabled={attaching}
                    onClick={() => audioFileRef.current?.click()}
                  >
                    {attaching ? "Aligning…" : "Replace"}
                  </button>
                  <button
                    type="button"
                    className="takes-audio-link"
                    disabled={attaching}
                    onClick={() => onRemoveAudio(selected)}
                  >
                    Remove
                  </button>
                </div>
              ) : (
                <div className="takes-audio-row">
                  <button
                    type="button"
                    className="takes-audio-link"
                    disabled={attaching}
                    onClick={() => audioFileRef.current?.click()}
                  >
                    {attaching ? "Aligning audio…" : "+ Attach bounced DAW audio (.wav, .mp3)"}
                  </button>
                </div>
              )}
              {attachError && <p className="audio-inline-error">{attachError}</p>}
              <input
                ref={audioFileRef}
                type="file"
                accept="audio/*,.wav,.mp3,.m4a,.flac,.ogg,.aac"
                hidden
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) void handleAudioFile(file);
                }}
              />

              <div className="takes-preview-section">
                <div className="takes-preview-toolbar">
                  <div className="takes-layer-toggles" role="group" aria-label="Video layers">
                    <button
                      type="button"
                      className="takes-layer-chip"
                      aria-pressed={showStaff}
                      onClick={() => setShowStaff((v) => !v)}
                    >
                      Staff
                    </button>
                    <button
                      type="button"
                      className="takes-layer-chip"
                      aria-pressed={showKeys}
                      onClick={() => setShowKeys((v) => !v)}
                    >
                      Keys
                    </button>
                    <button
                      type="button"
                      className="takes-layer-chip"
                      aria-pressed={showLogo}
                      onClick={() => setShowLogo((v) => !v)}
                    >
                      Logo
                    </button>
                  </div>
                  <Segmented
                    label="Video aspect ratio"
                    value={layout}
                    options={[["landscape", "16:9"], ["portrait", "9:16"]]}
                    onChange={setLayout}
                  />
                </div>
                {open && <VideoPreview take={selected} titleDraft={titleDraft} choices={choices} settings={settings} />}

                {selected.duration > 2 && (
                  <div className="takes-clip-bar">
                    <span className="label">Clip</span>
                    <span className="takes-clip-time">{clock(clip[0])}</span>
                    <div
                      className="dual-range"
                      style={
                        {
                          "--start": `${(clip[0] / selected.duration) * 100}%`,
                          "--end": `${(clip[1] / selected.duration) * 100}%`,
                        } as CSSProperties
                      }
                    >
                      <div className="dual-range-track">
                        <div className="dual-range-fill" />
                      </div>
                      <input
                        type="range"
                        aria-label="Clip start"
                        min={0}
                        max={selected.duration}
                        step={0.5}
                        value={clip[0]}
                        onChange={(e) => {
                          const v = Math.min(Number(e.target.value), clip[1] - 0.5);
                          setClip([Math.max(0, v), clip[1]]);
                        }}
                      />
                      <input
                        type="range"
                        aria-label="Clip end"
                        min={0}
                        max={selected.duration}
                        step={0.5}
                        value={clip[1]}
                        onChange={(e) => {
                          const v = Math.max(Number(e.target.value), clip[0] + 0.5);
                          setClip([clip[0], Math.min(selected.duration, v)]);
                        }}
                      />
                    </div>
                    <span className="takes-clip-time">{clock(clip[1])}</span>
                    {isTrimmed && (
                      <button
                        type="button"
                        className="takes-audio-link"
                        onClick={() => setClip([0, selected.duration])}
                      >
                        Reset
                      </button>
                    )}
                  </div>
                )}
              </div>

              {selectedJob && (
                <div className={`takes-export-bar${"error" in selectedJob ? " is-error" : ""}`}>
                  {"error" in selectedJob ? (
                    <span>{selectedJob.error}</span>
                  ) : (
                    <>
                      <div className="takes-export-info">
                        <span>Exporting {selectedJob.label} video…</span>
                        <span>{Math.round(selectedJob.progress * 100)}%</span>
                      </div>
                      <div className="takes-export-track">
                        <div className="takes-export-fill" style={{ width: `${Math.round(selectedJob.progress * 100)}%` }} />
                      </div>
                    </>
                  )}
                </div>
              )}

              <div className="takes-detail-actions">
                <button
                  type="button"
                  className="button takes-primary-btn"
                  disabled={busy}
                  onClick={() => {
                    onPlay(selected);
                    onClose();
                  }}
                >
                  <svg viewBox="0 0 14 14" aria-hidden="true">
                    <path d="M3.5 2.5 11.5 7 3.5 11.5z" fill="currentColor" stroke="none" />
                  </svg>
                  <span>Play on stage</span>
                </button>
                <button
                  type="button"
                  className="button"
                  disabled={!!job}
                  onClick={() => onExportVideo(selected, choices)}
                >
                  Export {layout === "landscape" ? "16:9" : "9:16"}
                  {isTrimmed ? ` (${clock(clipDuration)})` : ""}
                </button>
                <button
                  type="button"
                  className="button"
                  onClick={() => {
                    const target = isTrimmed ? sliceTake(selected, clip[0], clip[1]) : selected;
                    download(midiBlob(target), `${fileStem(selected)}.mid`);
                  }}
                >
                  Export MIDI
                </button>
                <button
                  type="button"
                  className="icon-button delete takes-delete-btn"
                  aria-label={`Delete ${takeLabel(selected)}`}
                  title="Delete take"
                  onClick={() => onDelete(selected)}
                >
                  <svg viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" />
                  </svg>
                </button>
              </div>
            </div>
          ) : (
            <div className="takes-detail-blank">
              <p>Record a take with <strong>Record</strong> or <strong>R</strong>, or drop any <strong>.mid</strong> file to inspect and export it here.</p>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
