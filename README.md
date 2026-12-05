<p align="center"><img src="docs/logo.png" alt="Mediant" width="640" /></p>

Mediant shows what you play on a MIDI keyboard. It names each chord as you play it and lights up the notes on a circle of fifths, a grand staff and an 88-key keyboard.

Try it at https://mediant.dev in Chrome, Edge or Firefox. Safari doesn't support MIDI keyboards.

![Mediant showing Fm11 on the circle of fifths, the grand staff and an 88-key keyboard](docs/screenshot.png)

## Use it

1. Plug in your MIDI keyboard and open https://mediant.dev.
2. Allow MIDI access when the browser asks.
3. Play. With no keyboard connected, keys A to K on your computer play an octave from middle C.

Pick a key at the top of the page and chords are spelled for that key with Roman numerals. Pick a sound to hear a built-in piano, or start the metronome and play along.

## Features

- Chord names with inversions, slash chords and extensions, such as Fm11 or Cmaj7/E — in **Standard** (`Cmaj7`, `Bm7♭5`, `Dm9`) or **Jazz / Real Book** (`CΔ7`, `Bø7`, `D-9`) style.
- Notes spelled for the chord or the key, with Roman numerals and close alternative readings right inside the circle of fifths.
- **Chord history tape** showing your recent progression at the bottom of the circle.
- Interval or note-name labels above every key you press, plus sustain pedal support and **Hold last chord**.
- **Focus mode** (`Shift+F`) for a distraction-free stage with just the circle, chord readout and 88-key keyboard.
- **Chord lookup** (`/`): search any chord by symbol or plain English (`Fm11`, `Bø7`, `D diminished`, `B flat minor 7`), step through inversions, Drop 2 and rootless voicings, and see diatonic, borrowed and secondary chords whenever a key is set.
- **Practice:** a distraction-free drill stage for chords and progressions across any combination of the 12 keys, with four voicing guides (**Close**, **Bass + chord**, **Spread**, **Shell**), an optional timer, auto-fading controls while you play, and local adaptive scheduling that brings back chords you slip or hesitate on.
- Felt, upright and grand piano sounds, and a metronome with tap tempo.
- **Takes Library & Stage Playback:** press **Record** or `R` (with a one-bar count-in when the metronome is on), import `.mid` files by drag-and-drop, and play takes back on stage with pause (`Space`), live scrubbing, A/B phrase looping (`L`, `[`, `]`) and `0.5×` / `0.75×` / `1×` speed control.
- **Video & MIDI export:** preview your take live in `16:9` or `9:16`, toggle **Staff**, **Keys** and **Logo**, name the take in place, and export as MP4 or MIDI.

![Mediant Focus Mode showing Fm11 on the circle of fifths and 88-key keyboard](docs/focus.png)

Mediant runs in your browser, with no account. Your playing never leaves your computer, and takes are saved locally in the browser you record them in. Chord names come from fixed music-theory rules, so the same notes always get the same name.

## Record your DAW's sound

A take can pair your MIDI notes with audio from Logic, FL Studio, Ableton or any other app, and exported videos use that sound. You have three options:

1. **Mac system audio (no driver):** in **Settings → Recording & DAW**, click **Connect** under **Mac system audio** and tick *"Also share system audio"* in Chrome's picker. Captures all system audio — mute notifications and other tabs while recording.
2. **Attach a DAW bounce:** record your MIDI take cleanly, bounce a `.wav` or `.mp3` from your DAW, and drop it onto the take in the **Takes** library. Mediant aligns the audio to your notes automatically.
3. **Hardware loopback or BlackHole 2ch (isolated DAW audio):** choose your interface's loopback input or install [BlackHole](https://github.com/ExistentialAudio/BlackHole) (`brew install --cask blackhole-2ch`), route your DAW to a Multi-Output Device in **Audio MIDI Setup**, and pick **BlackHole 2ch** under **Audio input device**.

## Packages

- `apps/web`: the web app, built with Vite and React.
- `packages/theory`: the theory engine. It names chords from held MIDI notes, spells each note, labels intervals and gives Roman numerals in a key.

## Develop

You need Node.js 22 or later.

```sh
npx -y pnpm@11.5.3 install
npx -y pnpm@11.5.3 --filter @mediant/web dev
npx -y pnpm@11.5.3 test
npx -y pnpm@11.5.3 typecheck
```

Every push to `main` runs the checks and deploys to https://mediant.dev.

## Sounds

The pianos come from free sample libraries. Each pack in `apps/web/public/sounds` has its own `LICENSE.txt`.

- Felt Piano: Fuchs & Möhr Felt Piano by Tom Guder, public domain.
- Upright Piano and Grand Piano: Versilian Community Sample Library by Versilian Studios, CC0 1.0.

`scripts/build-sounds.mjs` rebuilds the packs on macOS, using the built-in `afconvert` encoder.

## Licence

The code is MIT licensed. See `LICENSE`. The sample packs keep the licences listed above.
