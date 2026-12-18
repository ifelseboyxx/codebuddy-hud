import { nonEmptyStr } from './guards.ts';
import { sanitizeTerminalLabel, truncateText } from './text.ts';
import type { StdinData } from './types.ts';

const EFFORT_TIERS = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
export type EffortTier = (typeof EFFORT_TIERS)[number];

export interface ModelIdentity {
  readonly name: string;
  readonly effort: EffortTier | null;
}

const MAX_NAME_LEN = 32;

/** The host's display name (`Hy4 flash`), falling back to the model id. */
export function shortModelName(data: StdinData): string {
  const display = sanitizeTerminalLabel(nonEmptyStr(data.model?.display_name) ?? '');
  const name = display.length > 0 ? display : sanitizeTerminalLabel(nonEmptyStr(data.model?.id) ?? '');
  return truncateText(name, MAX_NAME_LEN);
}

export function normalizeEffort(raw: unknown): EffortTier | null {
  const value = nonEmptyStr(raw)?.trim().toLowerCase();
  if (value === undefined) return null;
  return (EFFORT_TIERS as readonly string[]).includes(value) ? (value as EffortTier) : null;
}

export function resolveModelIdentity(data: StdinData, hostEffort: string | null): ModelIdentity {
  return { name: shortModelName(data), effort: normalizeEffort(hostEffort) };
}
