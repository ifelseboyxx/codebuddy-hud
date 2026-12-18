import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { CODEBUDDY_HUD_VERSION, isRecord, NODE_RANGE_LABEL } from '../src/domain/guards.ts';
import { isMainEntry } from '../src/platform/main-entry.ts';

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIN_RELEASE_AGE_MINUTES = 1440;
const PLUGIN_JSON = '.codebuddy-plugin/plugin.json';
const MARKETPLACE_JSON = '.codebuddy-plugin/marketplace.json';
// CodeBuddy Code loads either file at a project root as a project-scope server, so a contributor opening this
// repo would get a server whose `${CODEBUDDY_PLUGIN_ROOT}` never resolves. The manifest declares it instead.
const PROJECT_MCP_FILES: readonly string[] = ['mcp.json', '.mcp.json'];
const PLUGIN_VALIDATE_ACTION = '.github/actions/codebuddy-plugin-validate/action.yml';
const CODEBUDDY_CLI_PACKAGE = '@tencent-ai/codebuddy-code';
// The CLI is the oracle for `validate:plugin` and `smoke:plugin`; a floating version silently changes what CI checks.
const CODEBUDDY_CLI_INSTALL_RE = /@tencent-ai\/codebuddy-code(@[\w.^~*<>=+-]*)?/g;
const EXACT_VERSION_RE = /^@\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const PACKAGE_NAME = 'codebuddy-hud';
const PLUGIN_NAME = 'terminal-hud';
const MCP_ENTRY_ARG = '${CODEBUDDY_PLUGIN_ROOT}/dist/mcp.mjs';
const KEBAB_CASE_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ALLOWED_PLUGIN_KEYS: ReadonlySet<string> = new Set([
  'name',
  'version',
  'description',
  'author',
  'homepage',
  'repository',
  'license',
  'keywords',
  'mcpServers',
]);
// Plugin components load from their default locations; anything else at the root is not shipped by CodeBuddy Code.
const FORBIDDEN_PLUGIN_ROOT_ENTRIES: readonly string[] = ['commands', 'agents', 'hooks', 'output-styles'];
const REQUIRED_PACKAGE_FILES: readonly string[] = ['dist', PLUGIN_JSON, MARKETPLACE_JSON, 'skills'];

function readManifestJson(rootDir: string, rel: string, errors: string[]): Record<string, unknown> | null {
  const abs = path.join(rootDir, rel);
  if (!existsSync(abs)) {
    errors.push(`${rel}: missing required file`);
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(readFileSync(abs, 'utf8'));
    if (!isRecord(parsed)) {
      errors.push(`${rel}: must be a JSON object`);
      return null;
    }
    return parsed;
  } catch (err) {
    errors.push(`${rel}: invalid JSON (${err instanceof Error ? err.message : String(err)})`);
    return null;
  }
}

function validateWorkspaceSupplyChain(rootDir: string, errors: string[]): void {
  const wsPath = path.join(rootDir, 'pnpm-workspace.yaml');
  if (!existsSync(wsPath)) {
    errors.push('pnpm-workspace.yaml: missing supply-chain policy file (PKG-01)');
    return;
  }
  const text = readFileSync(wsPath, 'utf8');
  const ageMatch = text.match(/^\s*minimumReleaseAge\s*:\s*(\d+)\s*$/m);
  const ageVal = ageMatch?.[1] ? Number.parseInt(ageMatch[1], 10) : 0;
  if (!Number.isFinite(ageVal) || ageVal < MIN_RELEASE_AGE_MINUTES) {
    errors.push(`pnpm-workspace.yaml: minimumReleaseAge must be >= ${MIN_RELEASE_AGE_MINUTES} (PKG-01)`);
  }
  if (!/^\s*blockExoticSubdeps\s*:\s*true\s*$/m.test(text)) {
    errors.push('pnpm-workspace.yaml: blockExoticSubdeps must be true (PKG-01)');
  }
  if (!/^\s*allowBuilds\s*:/m.test(text)) {
    errors.push('pnpm-workspace.yaml: allowBuilds policy must be explicitly declared (PKG-01)');
  }
}

function validatePackageJson(rootDir: string, errors: string[]): string | null {
  const pkg = readManifestJson(rootDir, 'package.json', errors);
  if (!pkg) return null;
  if (pkg.name !== PACKAGE_NAME) errors.push(`package.json: name must be '${PACKAGE_NAME}' (PKG-01)`);
  if (pkg.type !== 'module') errors.push("package.json: type must be 'module' (PKG-01)");
  for (const key of ['dependencies', 'optionalDependencies'] as const) {
    const deps = pkg[key];
    if (deps !== undefined && (!isRecord(deps) || Object.keys(deps).length > 0)) {
      errors.push(`package.json: ${key} must be empty (zero external runtime deps, PKG-01)`);
    }
  }
  const engines = isRecord(pkg.engines) ? pkg.engines : {};
  if (engines.node !== NODE_RANGE_LABEL) {
    errors.push(`package.json: engines.node must match NODE_RANGE_LABEL ('${NODE_RANGE_LABEL}') (PKG-01)`);
  }
  const scripts = isRecord(pkg.scripts) ? pkg.scripts : {};
  if (typeof scripts.preinstall === 'string' && scripts.preinstall.includes('scripts/')) {
    errors.push('package.json: preinstall must not invoke repo-only scripts/ (breaks published installs, PKG-01)');
  }
  const files = Array.isArray(pkg.files) ? pkg.files : [];
  for (const rel of REQUIRED_PACKAGE_FILES) {
    if (!files.includes(rel)) errors.push(`package.json: files must include '${rel}' (PKG-01)`);
  }
  if (typeof pkg.version !== 'string') {
    errors.push('package.json: version must be a string (PKG-01)');
    return null;
  }
  if (pkg.version !== CODEBUDDY_HUD_VERSION) {
    errors.push(
      `package.json: version '${pkg.version}' must match CODEBUDDY_HUD_VERSION '${CODEBUDDY_HUD_VERSION}' (PKG-01)`,
    );
  }
  return pkg.version;
}

function validatePluginJson(rootDir: string, pkgVersion: string | null, errors: string[]): void {
  const plugin = readManifestJson(rootDir, PLUGIN_JSON, errors);
  if (!plugin) return;
  for (const key of Object.keys(plugin)) {
    if (!ALLOWED_PLUGIN_KEYS.has(key)) {
      errors.push(`${PLUGIN_JSON}: unexpected key '${key}'; components load from default locations (PKG-02)`);
    }
  }
  if (plugin.name !== PLUGIN_NAME) errors.push(`${PLUGIN_JSON}: name must be '${PLUGIN_NAME}' (PKG-02)`);
  validatePluginMcpServers(rootDir, plugin, errors);
  if (pkgVersion !== null && plugin.version !== pkgVersion) {
    errors.push(`${PLUGIN_JSON}: version '${String(plugin.version)}' must match package.json '${pkgVersion}' (PKG-02)`);
  }
  const keywords = Array.isArray(plugin.keywords) ? plugin.keywords : [];
  for (const kw of keywords) {
    if (typeof kw !== 'string' || !KEBAB_CASE_RE.test(kw)) {
      errors.push(`${PLUGIN_JSON}: keyword '${String(kw)}' must be lowercase kebab-case (PKG-02)`);
    }
  }
  for (const entry of FORBIDDEN_PLUGIN_ROOT_ENTRIES) {
    if (existsSync(path.join(rootDir, entry))) {
      errors.push(`${entry}/: unexpected plugin component directory; codebuddy-hud ships skills and MCP only (PKG-02)`);
    }
  }
}

function validateMarketplaceJson(rootDir: string, errors: string[]): void {
  const market = readManifestJson(rootDir, MARKETPLACE_JSON, errors);
  if (!market) return;
  if (market.name !== PACKAGE_NAME) errors.push(`${MARKETPLACE_JSON}: name must be '${PACKAGE_NAME}' (PKG-02)`);
  const plugins = Array.isArray(market.plugins) ? market.plugins : [];
  const entry = plugins.find((item) => isRecord(item) && item.name === PLUGIN_NAME);
  if (plugins.length !== 1 || !isRecord(entry)) {
    errors.push(`${MARKETPLACE_JSON}: must list exactly the '${PLUGIN_NAME}' plugin (PKG-02)`);
    return;
  }
  if (entry.source !== './') errors.push(`${MARKETPLACE_JSON}: plugin source must be './' (PKG-02)`);
  if ('version' in entry) {
    errors.push(`${MARKETPLACE_JSON}: omit plugin version; ${PLUGIN_JSON} is the single source (PKG-02)`);
  }
}

function validatePluginMcpServers(rootDir: string, plugin: Record<string, unknown>, errors: string[]): void {
  for (const rel of PROJECT_MCP_FILES) {
    if (existsSync(path.join(rootDir, rel))) {
      errors.push(`${rel}: loads as a project-scope MCP server; declare it in ${PLUGIN_JSON} mcpServers (PKG-03)`);
    }
  }
  const servers = isRecord(plugin.mcpServers) ? plugin.mcpServers : null;
  const names = servers === null ? [] : Object.keys(servers);
  const server = servers?.[PACKAGE_NAME];
  if (names.length !== 1 || !isRecord(server)) {
    errors.push(`${PLUGIN_JSON}: mcpServers must declare exactly one '${PACKAGE_NAME}' server (PKG-03)`);
    return;
  }
  const args = Array.isArray(server.args) ? server.args : [];
  if (server.command !== 'node' || args.length !== 1 || args[0] !== MCP_ENTRY_ARG) {
    errors.push(`${PLUGIN_JSON}: server must run exactly \`node ${MCP_ENTRY_ARG}\` (PKG-03)`);
  }
  // The server reads no credentials, so it needs no environment beyond what CodeBuddy Code passes.
  for (const key of ['env', 'headers', 'url', 'type']) {
    if (key in server) errors.push(`${PLUGIN_JSON}: server must not set '${key}' (PKG-03)`);
  }
}

function validateSkillsLayout(rootDir: string, errors: string[]): void {
  const skillsDir = path.join(rootDir, 'skills');
  const names = existsSync(skillsDir) ? readdirSync(skillsDir) : [];
  if (names.length !== 1 || names[0] !== 'hud') {
    errors.push(
      `skills/: must contain exactly the 'hud' skill (found: ${names.length > 0 ? names.join(', ') : 'none'}) (PKG-02)`,
    );
  }
}

function validateCodebuddyCliPin(rootDir: string, errors: string[]): void {
  const abs = path.join(rootDir, PLUGIN_VALIDATE_ACTION);
  if (!existsSync(abs)) {
    errors.push(`${PLUGIN_VALIDATE_ACTION}: missing required file (PKG-01)`);
    return;
  }
  const installs = [...readFileSync(abs, 'utf8').matchAll(CODEBUDDY_CLI_INSTALL_RE)];
  if (installs.length === 0) errors.push(`${PLUGIN_VALIDATE_ACTION}: must install ${CODEBUDDY_CLI_PACKAGE} (PKG-01)`);
  for (const [spec, version = ''] of installs) {
    if (!EXACT_VERSION_RE.test(version)) {
      errors.push(
        `${PLUGIN_VALIDATE_ACTION}: pin ${CODEBUDDY_CLI_PACKAGE} to an exact version (got '${spec}') (PKG-01)`,
      );
    }
  }
}

export function validatePackageHygiene(rootDir: string = DEFAULT_ROOT): string[] {
  const errors: string[] = [];
  const pkgVersion = validatePackageJson(rootDir, errors);
  validatePluginJson(rootDir, pkgVersion, errors);
  validateMarketplaceJson(rootDir, errors);
  validateSkillsLayout(rootDir, errors);
  validateWorkspaceSupplyChain(rootDir, errors);
  validateCodebuddyCliPin(rootDir, errors);
  return errors;
}

if (isMainEntry(import.meta.url)) {
  const errors = validatePackageHygiene(DEFAULT_ROOT);
  if (errors.length > 0) {
    for (const err of errors) console.error(`[FAIL] package-hygiene: ${err}`);
    process.exit(1);
  }
  console.log('[OK] 包卫生与插件清单校验通过');
}
