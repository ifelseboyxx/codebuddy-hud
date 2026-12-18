import type { Visitor } from 'oxc-parser';

export const SETTINGS_SINGLE_WRITER = 'src/cli/wire.ts';

export const NETWORK_MODULES: ReadonlySet<string> = new Set([
  'node:http',
  'node:http2',
  'node:https',
  'node:net',
  'node:tls',
  'node:dgram',
  'node:dns',
  'http',
  'http2',
  'https',
  'net',
  'tls',
  'dgram',
  'dns',
  'undici',
]);

export const SQLITE_MODULES: ReadonlySet<string> = new Set(['node:sqlite', 'sqlite']);

// CodeBuddy Code credentials, account state, auth storage and prompt history are never read by the HUD.
const FORBIDDEN_CREDENTIAL_LITERALS: readonly string[] = [
  'user-state.json',
  'local_storage',
  'history.jsonl',
  'CODEBUDDY_API_KEY',
  'CODEBUDDY_AUTH_TOKEN',
  'CODEBUDDY_AUTH_SNAPSHOT_PATH',
  'apiKeyHelper',
  'copilot.tencent.com',
  'www.codebuddy.ai',
  'codebuddy.cn',
];

const SPAWN_CALLEES: ReadonlySet<string> = new Set([
  'spawn',
  'spawnSync',
  'exec',
  'execSync',
  'execFile',
  'execFileSync',
  'fork',
]);

const FORBIDDEN_SPAWN_BINARIES: ReadonlySet<string> = new Set(['security', 'secret-tool', 'cmdkey']);
const FORBIDDEN_BYPASS_FLAG = '--dangerously-skip-permissions';

const RAW_FS_WRITE_CALLEES: ReadonlySet<string> = new Set([
  'writeFileSync',
  'writeFile',
  'appendFileSync',
  'appendFile',
  'unlinkSync',
  'unlink',
  'rmSync',
  'rm',
  'renameSync',
  'rename',
  'copyFileSync',
  'copyFile',
  'mkdirSync',
  'mkdir',
]);

const OPEN_CALLEES: ReadonlySet<string> = new Set(['openSync', 'open']);

const SETTINGS_MUTATION_CALLEES: ReadonlySet<string> = new Set([...RAW_FS_WRITE_CALLEES, 'writeFileAtomic']);

function isReadOnlyOpen(args: readonly unknown[]): boolean {
  const flags = args[1] as { type?: string; value?: unknown } | undefined;
  return flags?.type === 'Literal' && flags.value === 'r';
}

function getKeyName(node: unknown): string | null {
  if (typeof node !== 'object' || node === null) return null;
  const rec = node as { type?: string; name?: unknown; value?: unknown };
  if (rec.type === 'Identifier' && typeof rec.name === 'string') return rec.name;
  if (rec.type === 'Literal' && typeof rec.value === 'string') return rec.value;
  return null;
}

function getCalleeName(callee: unknown): string | null {
  if (typeof callee !== 'object' || callee === null) return null;
  const rec = callee as { type?: string; name?: unknown; computed?: boolean; property?: unknown };
  if (rec.type === 'Identifier' && typeof rec.name === 'string') return rec.name;
  if (rec.type === 'MemberExpression' && !rec.computed) return getKeyName(rec.property);
  return null;
}

function isGlobalApiRef(callee: unknown, apiName: string): boolean {
  if (typeof callee !== 'object' || callee === null) return false;
  const rec = callee as { type?: string; name?: unknown; object?: unknown; property?: unknown };
  if (rec.type === 'Identifier' && rec.name === apiName) return true;
  if (rec.type === 'MemberExpression') {
    const objName = getKeyName(rec.object);
    if ((objName === 'globalThis' || objName === 'global') && getKeyName(rec.property) === apiName) {
      return true;
    }
  }
  return false;
}

function collectStringsInExpr(expr: unknown, out: string[]): void {
  if (typeof expr !== 'object' || expr === null) return;
  const rec = expr as Record<string, unknown>;
  if (rec.type === 'Literal' && typeof rec.value === 'string') {
    out.push(rec.value);
    return;
  }
  if (rec.type === 'TemplateLiteral') {
    const quasis = Array.isArray(rec.quasis) ? (rec.quasis as Array<{ value?: { raw?: string } }>) : [];
    for (const q of quasis) {
      if (typeof q.value?.raw === 'string') out.push(q.value.raw);
    }
    const exprs = Array.isArray(rec.expressions) ? rec.expressions : [];
    for (const item of exprs) collectStringsInExpr(item, out);
    return;
  }
  if (rec.type === 'ArrayExpression' && Array.isArray(rec.elements)) {
    for (const el of rec.elements) collectStringsInExpr(el, out);
    return;
  }
  if (rec.type === 'BinaryExpression' || rec.type === 'LogicalExpression') {
    collectStringsInExpr(rec.left, out);
    collectStringsInExpr(rec.right, out);
    return;
  }
  if (rec.type === 'ConditionalExpression') {
    collectStringsInExpr(rec.consequent, out);
    collectStringsInExpr(rec.alternate, out);
    return;
  }
  if (rec.type === 'CallExpression' && Array.isArray(rec.arguments)) {
    for (const arg of rec.arguments) collectStringsInExpr(arg, out);
  }
}

export interface SecurityFenceOptions {
  readonly relPosix: string;
  readonly isProdSrc: boolean;
  readonly isPureLayer: boolean;
  readonly isCollector: boolean;
}

export interface SecurityFenceTracker {
  readonly handlers: Pick<
    ConstructorParameters<typeof Visitor>[0],
    'Literal' | 'TemplateLiteral' | 'MemberExpression' | 'NewExpression' | 'VariableDeclarator'
  >;
  onCallExpression(node: { callee: unknown; arguments: readonly unknown[] }): void;
  onSpecifier(spec: string): void;
  collectErrors(): string[];
}

export function createCodebuddySecurityFence(opts: SecurityFenceOptions): SecurityFenceTracker {
  const { relPosix, isProdSrc, isPureLayer, isCollector } = opts;
  const checkSettingsSingleWriter = isProdSrc && relPosix !== SETTINGS_SINGLE_WRITER;

  const errors = new Set<string>();
  const requireFnNames = new Set<string>(['require']);
  let hasSettingsLiteral = false;
  let hasSettingsMutationCall = false;

  const checkStringValue = (val: string): void => {
    if (isProdSrc) {
      for (const needle of FORBIDDEN_CREDENTIAL_LITERALS) {
        if (val.includes(needle)) {
          errors.add(`${relPosix}: forbidden credential/host-asset literal '${needle}' (AST-02)`);
        }
      }
    }
    if (checkSettingsSingleWriter && (val === 'settings.json' || val.endsWith('/settings.json'))) {
      hasSettingsLiteral = true;
    }
  };

  return {
    handlers: {
      Literal(node): void {
        if (typeof node.value === 'string') checkStringValue(node.value);
      },
      TemplateLiteral(node): void {
        for (const q of node.quasis) {
          checkStringValue(q.value.raw);
        }
      },
      MemberExpression(node): void {
        // `process.env.CODEBUDDY_API_KEY` names the credential as an identifier, not a string literal.
        const propName = node.computed ? null : getKeyName(node.property);
        if (propName !== null) checkStringValue(propName);
        if (!isPureLayer) return;
        const objName = getKeyName(node.object);
        if (objName === 'process') {
          errors.add(`${relPosix}: ambient 'process.*' access is forbidden in pure layer (GRAPH-03)`);
        }
      },
      NewExpression(node): void {
        if (isProdSrc && isGlobalApiRef(node.callee, 'WebSocket')) {
          errors.add(`${relPosix}: global network API 'WebSocket' is forbidden (AST-01)`);
        }
        if (isPureLayer && getKeyName(node.callee) === 'Date' && node.arguments.length === 0) {
          errors.add(`${relPosix}: zero-arg 'new Date()' is forbidden in pure layer; inject nowMs (GRAPH-03)`);
        }
      },
      VariableDeclarator(node): void {
        if (node.id.type === 'ObjectPattern') {
          // `const { CODEBUDDY_API_KEY } = process.env`
          for (const prop of node.id.properties) {
            const keyName = prop.type === 'Property' && !prop.computed ? getKeyName(prop.key) : null;
            if (keyName !== null) checkStringValue(keyName);
          }
          return;
        }
        if (!isProdSrc || node.id.type !== 'Identifier' || node.init?.type !== 'CallExpression') return;
        const initCallee = getCalleeName(node.init.callee);
        if (initCallee === 'createRequire') {
          requireFnNames.add(node.id.name);
        }
      },
    },
    onCallExpression(node): void {
      if (isProdSrc && isGlobalApiRef(node.callee, 'fetch')) {
        errors.add(`${relPosix}: global network API 'fetch' is forbidden (AST-01)`);
      }

      if (isPureLayer) {
        const rec = node.callee as { type?: string; object?: unknown; property?: unknown } | null;
        if (
          rec?.type === 'MemberExpression' &&
          getKeyName(rec.object) === 'Date' &&
          getKeyName(rec.property) === 'now'
        ) {
          errors.add(`${relPosix}: 'Date.now()' is forbidden in pure layer; inject nowMs (GRAPH-03)`);
        }
      }

      const calleeName = getCalleeName(node.callee);
      if (calleeName === null) return;

      if (calleeName === 'createRequire') {
        requireFnNames.add('createRequire');
      }

      if (isProdSrc && (calleeName === 'require' || requireFnNames.has(calleeName))) {
        const firstArg = node.arguments[0] as { type?: string; value?: unknown } | undefined;
        if (firstArg?.type === 'Literal' && typeof firstArg.value === 'string') {
          this.onSpecifier(firstArg.value);
        }
      }

      if (isProdSrc && SPAWN_CALLEES.has(calleeName)) {
        const strings: string[] = [];
        for (const arg of node.arguments) collectStringsInExpr(arg, strings);
        const firstStrs: string[] = [];
        if (node.arguments.length > 0) collectStringsInExpr(node.arguments[0], firstStrs);
        for (const s of firstStrs) {
          const base = s.trim().split(/[/\\]/).pop()?.toLowerCase() ?? '';
          const cmdWord = base.split(/\s+/)[0] ?? '';
          if (FORBIDDEN_SPAWN_BINARIES.has(cmdWord)) {
            errors.add(`${relPosix}: OS keychain binary '${cmdWord}' is forbidden in process spawn (AST-02)`);
          }
        }
        for (const s of strings) {
          if (s.includes(FORBIDDEN_BYPASS_FLAG)) {
            errors.add(`${relPosix}: '${FORBIDDEN_BYPASS_FLAG}' is forbidden in process spawn (AST-02)`);
          }
        }
      }

      const isWritingOpen = OPEN_CALLEES.has(calleeName) && !isReadOnlyOpen(node.arguments);
      if (isCollector && (RAW_FS_WRITE_CALLEES.has(calleeName) || isWritingOpen)) {
        errors.add(
          `${relPosix}: raw filesystem mutator '${calleeName}' is forbidden in src/collectors/; write Hud Home caches with writeFileAtomic (AST-03)`,
        );
      }

      if (checkSettingsSingleWriter && (SETTINGS_MUTATION_CALLEES.has(calleeName) || isWritingOpen)) {
        hasSettingsMutationCall = true;
      }
    },
    onSpecifier(spec: string): void {
      if (isProdSrc && NETWORK_MODULES.has(spec)) {
        errors.add(`${relPosix}: network module '${spec}' is forbidden across all src/ (AST-01)`);
      }
      if (isProdSrc && SQLITE_MODULES.has(spec)) {
        errors.add(`${relPosix}: '${spec}' is forbidden; the HUD reads no databases (AST-04)`);
      }
    },
    collectErrors(): string[] {
      if (checkSettingsSingleWriter && hasSettingsMutationCall && hasSettingsLiteral) {
        errors.add(`${relPosix}: CodeBuddy settings.json may only be mutated in ${SETTINGS_SINGLE_WRITER} (AST-03)`);
      }
      return [...errors].sort();
    },
  };
}
