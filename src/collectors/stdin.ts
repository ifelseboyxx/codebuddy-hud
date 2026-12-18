import { asRecord, isFiniteNum, nonEmptyStr, sanitizeContextUsage } from '../domain/guards.ts';
import type { StdinData, TeamInfo } from '../domain/types.ts';

function str(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function num(value: unknown): number | undefined {
  return isFiniteNum(value) ? value : undefined;
}

function count(value: unknown): number | undefined {
  return isFiniteNum(value) && Number.isInteger(value) && value >= 0 ? value : undefined;
}

function team(value: unknown): TeamInfo | null {
  const t = asRecord(value);
  const name = nonEmptyStr(t?.name);
  const active = count(t?.active_members);
  const total = count(t?.total_members);
  return name !== undefined && active !== undefined && total !== undefined
    ? { name, active_members: active, total_members: total }
    : null;
}

/** The project a frame belongs to: CodeBuddy Code's project directory, falling back to the current one. */
export function projectDirOf(data: StdinData): string | undefined {
  return nonEmptyStr(data.workspace?.project_dir) ?? nonEmptyStr(data.workspace?.current_dir) ?? nonEmptyStr(data.cwd);
}

/** Projects the untrusted stdin JSON onto `StdinData`, dropping anything with the wrong type. */
export function parseStdin(text: string): StdinData {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return {};
  }
  const d = asRecord(raw);
  if (!d) return {};
  const workspace = asRecord(d.workspace);
  const model = asRecord(d.model);
  const ctx = asRecord(d.context_window);
  const cost = asRecord(d.cost);
  return {
    session_id: str(d.session_id),
    session_name: str(d.session_name),
    transcript_path: str(d.transcript_path),
    cwd: str(d.cwd),
    version: str(d.version),
    permission_mode: str(d.permission_mode),
    workspace: workspace ? { current_dir: str(workspace.current_dir), project_dir: str(workspace.project_dir) } : null,
    model: model ? { id: str(model.id), display_name: str(model.display_name) } : null,
    context_window: ctx
      ? {
          context_window_size: num(ctx.context_window_size) ?? null,
          current_usage: sanitizeContextUsage(ctx.current_usage),
          used_percentage: num(ctx.used_percentage) ?? null,
          remaining_percentage: num(ctx.remaining_percentage) ?? null,
        }
      : null,
    cost: cost
      ? {
          total_duration_ms: num(cost.total_duration_ms) ?? null,
          total_api_duration_ms: num(cost.total_api_duration_ms) ?? null,
          total_lines_added: num(cost.total_lines_added) ?? null,
          total_lines_removed: num(cost.total_lines_removed) ?? null,
        }
      : null,
    team: team(d.team),
    exceeds_200k_tokens: d.exceeds_200k_tokens === true,
  };
}
