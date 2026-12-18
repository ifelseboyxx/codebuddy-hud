import {
  type HudConfig,
  isLineId,
  isPresetId,
  isSegmentId,
  LINE_IDS,
  MAX_LINES,
  PRESET_IDS,
  resolveConfig,
  SEGMENT_IDS,
} from '../domain/config.ts';
import { isRecord } from '../domain/guards.ts';
import { readJsonStrict, writeFileAtomic } from '../platform/atomic-fs.ts';

export interface ConfigureRequest {
  readonly preset?: string;
  readonly enable: readonly string[];
  readonly disable: readonly string[];
  readonly set: readonly string[];
  readonly reset: boolean;
}

const NUMERIC_KEYS = ['maxAgentChips'] as const;

function applyToggle(next: Record<string, unknown>, effective: HudConfig, id: string, on: boolean): void {
  if (isLineId(id)) {
    const lines = effective.lines;
    if (on && !lines.includes(id) && lines.length >= MAX_LINES) {
      throw new Error(
        `Cannot enable "${id}": CodeBuddy Code shows at most ${MAX_LINES} status rows. Disable one of: ${lines.join(', ')}`,
      );
    }
    next.lines = on ? (lines.includes(id) ? lines : [...lines, id]) : lines.filter((l) => l !== id);
    return;
  }
  if (isSegmentId(id)) {
    next.segments = { ...(isRecord(next.segments) ? next.segments : {}), [id]: on };
    return;
  }
  throw new Error(
    `Unknown line or segment "${id}". Lines: ${LINE_IDS.join(', ')}. Segments: ${SEGMENT_IDS.join(', ')}`,
  );
}

function applySet(next: Record<string, unknown>, assignment: string): void {
  const eq = assignment.indexOf('=');
  const key = assignment.slice(0, eq).trim();
  const value = assignment.slice(eq + 1).trim();
  if (eq <= 0 || value.length === 0) throw new Error(`Expected key=value, got "${assignment}"`);
  if ((NUMERIC_KEYS as readonly string[]).includes(key)) {
    const num = Number(value);
    if (!Number.isFinite(num)) throw new Error(`${key} must be a number`);
    next[key] = num;
    return;
  }
  throw new Error(`Unknown key "${key}". Settable: ${NUMERIC_KEYS.join(', ')}`);
}

/** Applies a configure request to the stored config file and returns the new effective config. */
export function configureHud(configPath: string, request: ConfigureRequest): HudConfig {
  const stored = readJsonStrict(configPath);
  if (stored !== undefined && !isRecord(stored)) throw new Error(`Refusing to modify ${configPath}: not a JSON object`);
  let next: Record<string, unknown> = request.reset ? {} : { ...stored };

  if (request.preset !== undefined) {
    if (!isPresetId(request.preset))
      throw new Error(`Unknown preset "${request.preset}". Presets: ${PRESET_IDS.join(', ')}`);
    // Switching preset discards line/segment overrides layered on the previous one.
    const { lines: _lines, segments: _segments, ...rest } = next;
    next = { ...rest, preset: request.preset };
  }
  // Disables first, so one request can swap a line in without tripping the row cap.
  for (const id of request.disable) applyToggle(next, resolveConfig(next), id, false);
  for (const id of request.enable) applyToggle(next, resolveConfig(next), id, true);
  for (const assignment of request.set) applySet(next, assignment);

  const effective = resolveConfig(next);
  for (const key of NUMERIC_KEYS) {
    if (key in next && next[key] !== effective[key]) throw new Error(`${key} is out of range`);
  }
  writeFileAtomic(configPath, `${JSON.stringify(next, null, 2)}\n`);
  return effective;
}
