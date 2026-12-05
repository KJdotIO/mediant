import { useMemo, useState } from "react";
import { Meter } from "../audio/Meter.tsx";
import { MenuSelect, type SelectGroup } from "../MenuSelect.tsx";
import { SettingRow, SettingSwitch } from "../SettingsPanel.tsx";
import type { Settings } from "../settings.ts";
import { SYSTEM_AUDIO_ID, useAudioInputs, useInputLevel, useSystemAudio } from "./audioInput.ts";

interface Props {
  settings: Settings;
  update: (patch: Partial<Settings>) => void;
  /** True while the Recording tab is visible, so the level meter listens. */
  active: boolean;
}

const BREW_CMD = "brew install --cask blackhole-2ch";

/** Picks how takes capture DAW audio: one-click Mac System Audio, or a hardware/BlackHole input. */
export function AudioSource({ settings, update, active }: Props) {
  const { inputs, named, allow } = useAudioInputs();
  const system = useSystemAudio();
  const isSystem = settings.audioInput === SYSTEM_AUDIO_ID;
  const known = isSystem ? system.connected : inputs.some((input) => input.deviceId === settings.audioInput);
  const level = useInputLevel(settings.audioInput, active && known);
  const [guideOpen, setGuideOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  const groups = useMemo<SelectGroup[]>(() => {
    const options = [{ value: "", label: "Notes only" }];
    if (!isSystem && !known && settings.audioInput) {
      options.push({
        value: settings.audioInput,
        label: `${settings.audioLabel || "Saved input"}${named ? " (not connected)" : ""}`,
      });
    }
    for (const input of inputs) options.push({ value: input.deviceId, label: input.label });
    return [{ options }];
  }, [inputs, isSystem, known, named, settings.audioInput, settings.audioLabel]);

  const toggleSystem = async () => {
    if (system.connected && isSystem) {
      system.disconnect();
      update({ audioInput: "", audioLabel: "" });
      return;
    }
    const ok = await system.connect();
    if (ok) update({ audioInput: SYSTEM_AUDIO_ID, audioLabel: "System audio" });
  };

  const copyCommand = async () => {
    try {
      await navigator.clipboard.writeText(BREW_CMD);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* ignore clipboard denial */
    }
  };

  return (
    <>
      <SettingRow
        title="Mac system audio"
        description="Record Logic, FL Studio, or any app directly with no driver. Captures all system audio — mute notifications and other tabs while recording."
      >
        <button
          type="button"
          className={`button${system.connected && isSystem ? " is-armed" : ""}`}
          onClick={() => void toggleSystem()}
        >
          {system.connected && isSystem ? "Disconnect" : "Connect"}
        </button>
      </SettingRow>

      {system.error && <p className="audio-inline-error">{system.error}</p>}

      <SettingRow
        title="Audio input device"
        description="Or record from an interface loopback or BlackHole without a browser share prompt."
      >
        <div className="audio-source-controls">
          <MenuSelect
            ariaLabel="Audio input device"
            value={isSystem ? "" : settings.audioInput}
            groups={groups}
            compact
            onChange={(deviceId) => {
              if (deviceId && system.connected) system.disconnect();
              const input = inputs.find((i) => i.deviceId === deviceId);
              update({ audioInput: input?.deviceId ?? "", audioLabel: input?.label ?? "" });
            }}
          />
          {!named && (
            <button type="button" className="button button-subtle" onClick={() => void allow()}>
              Show input names
            </button>
          )}
        </div>
      </SettingRow>

      {settings.audioInput && known && (
        <SettingRow title="Input level" description="Play a note in your DAW to confirm audio is arriving.">
          <Meter analyser={level} label={`${settings.audioLabel} level`} />
        </SettingRow>
      )}

      {settings.audioInput && (
        <SettingSwitch
          title="Show level meter on deck"
          description="Keep the live level meter visible above the keyboard while playing."
          checked={settings.monitorInput}
          onChange={(monitorInput) => update({ monitorInput })}
        />
      )}

      <div className="daw-card">
        <button
          type="button"
          className="daw-card-toggle"
          aria-expanded={guideOpen}
          onClick={() => setGuideOpen((o) => !o)}
        >
          <div className="daw-card-head">
            <span className="daw-card-title">Alternative: isolate your DAW with BlackHole 2ch</span>
            <span className="daw-card-sub">Route Logic or FL Studio without capturing system notifications</span>
          </div>
          <svg className="daw-chevron" viewBox="0 0 10 6" aria-hidden="true">
            <path d="M1 1.25 5 4.75 9 1.25" />
          </svg>
        </button>

        <div className="daw-card-collapse" data-open={guideOpen}>
          <div className="daw-card-body">
            <div className="daw-cmd">
              <code>{BREW_CMD}</code>
              <button type="button" className="button daw-copy" onClick={copyCommand}>
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
            <ol className="daw-steps">
              <li>Install BlackHole 2ch with the command above (or from existential.audio), then restart.</li>
              <li>Open <strong>Audio MIDI Setup</strong>, click <strong>+</strong>, and create a <strong>Multi-Output Device</strong>.</li>
              <li>Check your headphones/speakers first, then <strong>BlackHole 2ch</strong> with Drift Correction on.</li>
              <li>Set your DAW output to the Multi-Output Device, choose <strong>BlackHole 2ch</strong> above, and set Mediant Sound to Off.</li>
            </ol>
          </div>
        </div>
      </div>
    </>
  );
}
