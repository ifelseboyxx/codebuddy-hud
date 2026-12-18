#!/usr/bin/env node
import { isSupportedNodeVersion, NODE_RANGE_LABEL, nonEmptyStr } from './domain/guards.ts';
import { startStatusServer } from './mcp/status-server.ts';
import { isMainEntry } from './platform/main-entry.ts';

const SIGNAL_EXIT_GRACE_MS = 250;

if (isMainEntry(import.meta.url)) {
  if (isSupportedNodeVersion(process.versions.node)) {
    const env = process.env;
    const projectDir = nonEmptyStr(env.CODEBUDDY_PROJECT_DIR)?.trim() ?? process.cwd();
    const server = startStatusServer({ env, projectDir, nowMs: () => Date.now() }, process.stdin, process.stdout);
    const onSignal = (): void => {
      server.close();
      // Guard against backpressured stdout keeping the event loop alive on shutdown.
      setTimeout(() => process.exit(0), SIGNAL_EXIT_GRACE_MS).unref();
    };
    process.once('SIGINT', onSignal);
    process.once('SIGTERM', onSignal);
    void server.closed.finally(() => {
      process.off('SIGINT', onSignal);
      process.off('SIGTERM', onSignal);
    });
  } else {
    process.stderr.write(`codebuddy-hud-mcp requires Node ${NODE_RANGE_LABEL} (found ${process.versions.node})\n`);
    process.exitCode = 1;
  }
}
