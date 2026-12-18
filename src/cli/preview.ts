import { readHudConfig } from '../collectors/config-store.ts';
import { readLatestFrame } from '../collectors/last-frame.ts';
import { collectRenderInput } from '../collectors/render-input.ts';
import { defaultConfig, PRESET_IDS, type PresetId } from '../domain/config.ts';
import type { ColorDepth } from '../domain/types.ts';
import { applyColorDepth, BOLD, MUTED, RESET } from '../render/ansi.ts';
import { formatHud } from '../render/format-hud.ts';
import { previewFixture } from '../render/preview-fixture.ts';

export interface PreviewOptions {
  readonly preset: PresetId | null;
  readonly all: boolean;
  readonly live: boolean;
  /** `null` uses the live frame's host width (or the terminal width for fixtures). */
  readonly width: number | null;
  readonly fallbackWidth: number;
  readonly colorDepth: ColorDepth;
  readonly env: NodeJS.ProcessEnv;
  readonly nowMs: number;
}

export function runPreview(options: PreviewOptions): string {
  const frame = options.live ? readLatestFrame(options.env) : null;
  if (options.live && frame === null) {
    throw new Error(
      'No live frame yet. Run codebuddy-hud status to check wiring, then let CodeBuddy Code refresh the status line.',
    );
  }
  const width = options.width ?? frame?.termWidth ?? options.fallbackWidth;
  const presets: readonly (PresetId | null)[] = options.all ? PRESET_IDS : [options.preset];
  const blocks = presets.map((preset) => {
    const config = preset === null ? readHudConfig(options.env) : defaultConfig(preset);
    const input =
      frame === null
        ? { ...previewFixture(options.nowMs), config, termWidth: width, nowMs: options.nowMs }
        : collectRenderInput(frame.data, { env: options.env, nowMs: options.nowMs, termWidth: width, config });
    const lines = formatHud(input, { colorDepth: options.colorDepth });
    if (!options.all) return lines.join('\n');
    const title = applyColorDepth(`${BOLD}${preset}${RESET} ${MUTED}(${width} cols)${RESET}`, options.colorDepth);
    return [title, ...lines].join('\n');
  });
  return blocks.join('\n\n');
}
