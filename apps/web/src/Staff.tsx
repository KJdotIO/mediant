import type { NoteReading } from "@mediant/theory";
import { useEffect, useRef } from "react";
import {
  Accidental,
  Annotation,
  AnnotationVerticalJustify,
  Formatter,
  Renderer,
  type RenderContext,
  Stave,
  StaveConnector,
  StaveNote,
  Voice,
} from "vexflow/bravura";
import { ottava } from "./logic.ts";

const WIDTH = 300;
const HEIGHT = 290;
const INK = { fillStyle: "#737373", strokeStyle: "#737373" };
const NOTE = { fillStyle: "#f5f5f5", strokeStyle: "#f5f5f5" };
const ROOT = { fillStyle: "#ff8f3f", strokeStyle: "#ff8f3f" };
const OTTAVA_TEXT = { treble: ["", "8va", "15ma"], bass: ["", "8vb", "15mb"] } as const;

const NAME = /^([A-G])(#{0,2}|b{0,2})(-?\d+)$/;

function vexKey(name: string, shift: number): { key: string; accidental: string } {
  const [, letter = "C", accidental = "", octave = "4"] = NAME.exec(name) ?? [];
  return { key: `${letter.toLowerCase()}${accidental}/${Number(octave) + shift}`, accidental };
}

function draw(element: HTMLDivElement, notes: NoteReading[], rootPc: number | undefined) {
  element.replaceChildren();
  const renderer = new Renderer(element, Renderer.Backends.SVG);
  renderer.resize(WIDTH, HEIGHT);
  const svg = element.querySelector("svg");
  svg?.setAttribute("viewBox", `0 0 ${WIDTH} ${HEIGHT}`);
  svg?.removeAttribute("width");
  svg?.removeAttribute("height");
  svg?.style.removeProperty("width");
  svg?.style.removeProperty("height");
  renderStaff(renderer.getContext(), notes, rootPc);
}

/** The size of the staff drawing, before any scaling. */
export const STAFF_SIZE = { width: WIDTH, height: HEIGHT };

/** Draws the grand staff with the chord into any VexFlow context: SVG in the app, canvas in videos. */
export function renderStaff(context: RenderContext, notes: NoteReading[], rootPc: number | undefined) {
  context.setFillStyle(INK.fillStyle);
  context.setStrokeStyle(INK.strokeStyle);

  const treble = new Stave(24, 30, WIDTH - 34).addClef("treble");
  const bass = new Stave(24, 140, WIDTH - 34).addClef("bass");
  for (const stave of [treble, bass]) stave.setStyle(INK).setContext(context).draw();
  for (const type of ["brace", "singleLeft", "singleRight"] as const) {
    new StaveConnector(treble, bass).setType(type).setStyle(INK).setContext(context).draw();
  }

  const parts = (["treble", "bass"] as const)
    .map((clef) => ({
      clef,
      stave: clef === "treble" ? treble : bass,
      notes: notes.filter((n) => (clef === "treble" ? n.midi >= 60 : n.midi < 60)),
    }))
    .filter((part) => part.notes.length > 0);
  if (parts.length === 0) return;

  const voices = parts.map(({ stave, clef, notes: part }) => {
    const octaves = ottava(part.map((n) => n.midi), clef);
    const shift = clef === "treble" ? -octaves : octaves;
    const spelled = part.map((n) => vexKey(n.name, shift));
    const chord = new StaveNote({ keys: spelled.map((s) => s.key), duration: "w", clef });
    chord.setStyle(NOTE);
    part.forEach((n, i) => {
      if (n.pitchClass === rootPc) chord.setKeyStyle(i, ROOT);
      const accidental = spelled[i]!.accidental;
      if (accidental) chord.addModifier(new Accidental(accidental).setStyle(n.pitchClass === rootPc ? ROOT : NOTE), i);
    });
    if (octaves) {
      const mark = new Annotation(OTTAVA_TEXT[clef][octaves])
        .setVerticalJustification(clef === "treble" ? AnnotationVerticalJustify.TOP : AnnotationVerticalJustify.BOTTOM)
        .setFont("Plus Jakarta Sans Variable", 11, "bold", "italic");
      chord.addModifier(mark.setStyle(INK), 0);
    }
    return { stave, voice: new Voice({ numBeats: 4, beatValue: 4 }).addTickables([chord]) };
  });

  const formatter = new Formatter();
  for (const { voice } of voices) formatter.joinVoices([voice]);
  formatter.format(voices.map(({ voice }) => voice), treble.getNoteEndX() - treble.getNoteStartX() - 20);
  for (const { stave, voice } of voices) voice.draw(context, stave);
}

interface Props {
  notes: NoteReading[];
  rootPc: number | undefined;
  dim: boolean;
}

export function GrandStaff({ notes, rootPc, dim }: Props) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    document.fonts.load("30px Bravura").then(() => {
      if (!cancelled && ref.current) draw(ref.current, notes, rootPc);
    });
    return () => {
      cancelled = true;
    };
  }, [notes, rootPc]);

  return <div ref={ref} className={`staff${dim ? " is-dim" : ""}`} aria-hidden="true" />;
}
