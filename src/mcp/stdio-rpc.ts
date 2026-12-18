import { StringDecoder } from 'node:string_decoder';

import { isFiniteNum, isRecord } from '../domain/guards.ts';

const MAX_RPC_LINE_BYTES = 1024 * 1024;
const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
export const METHOD_NOT_FOUND = -32601;
export const INVALID_PARAMS = -32602;
const INTERNAL_ERROR = -32603;

export type JsonRpcId = string | number | null;

interface JsonRpcRequest {
  readonly id?: JsonRpcId;
  readonly method: string;
  readonly params: Record<string, unknown>;
}

interface JsonRpcErrorBody {
  readonly code: number;
  readonly message: string;
}

interface JsonRpcResponse {
  readonly jsonrpc: '2.0';
  readonly id: JsonRpcId;
  readonly result?: object;
  readonly error?: JsonRpcErrorBody;
}

/** Thrown by a handler to answer with a JSON-RPC error object instead of a result. */
export class JsonRpcError extends Error {
  readonly code: number;

  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

/** Returns the JSON `result` object for a request, or throws `JsonRpcError`. */
export type JsonRpcHandler = (method: string, params: Record<string, unknown>) => object;

export interface StdioRpcServerHandle {
  readonly close: () => void;
  readonly closed: Promise<void>;
}

interface EventedWritableStream extends NodeJS.WritableStream {
  on(event: string, listener: (...args: unknown[]) => void): this;
  off(event: string, listener: (...args: unknown[]) => void): this;
  readonly destroyed?: boolean;
  readonly writableEnded?: boolean;
}

interface InspectableReadableStream extends NodeJS.ReadableStream {
  unref?(): unknown;
  readonly readableEnded?: boolean;
  readonly destroyed?: boolean;
}

interface SafeFrameWriter {
  readonly write: (response: JsonRpcResponse) => void;
  readonly onServerClosed: () => void;
}

function createSafeFrameWriter(stdout: NodeJS.WritableStream, onBroken: () => void): SafeFrameWriter {
  const stream = stdout as EventedWritableStream;
  const hasEvents = typeof stream.on === 'function' && typeof stream.off === 'function';
  const supportsWriteCallback = hasEvents && typeof stream.end === 'function';
  let serverClosed = false;
  let broken = false;
  let errorDetached = !hasEvents;
  let pendingWrites = 0;
  let pendingErrorEmit = false;
  let detachTimer: ReturnType<typeof setImmediate> | null = null;

  const cancelDetachTimer = (): void => {
    if (detachTimer !== null) {
      clearImmediate(detachTimer);
      detachTimer = null;
    }
  };

  const detachErrorNow = (): void => {
    if (errorDetached) return;
    errorDetached = true;
    cancelDetachTimer();
    stream.off('error', onError);
  };

  const detachErrorIfDrained = (): void => {
    if (serverClosed && !errorDetached && pendingWrites === 0 && !pendingErrorEmit) {
      detachErrorNow();
    }
  };

  const scheduleErrorDetach = (): void => {
    if (!hasEvents || errorDetached || detachTimer !== null) return;
    detachTimer = setImmediate(() => {
      detachTimer = null;
      pendingErrorEmit = false;
      detachErrorIfDrained();
    });
    if (typeof detachTimer.unref === 'function') detachTimer.unref();
  };

  function onError(): void {
    broken = true;
    if (pendingWrites === 0) {
      pendingErrorEmit = false;
      cancelDetachTimer();
    }
    onBroken();
    detachErrorIfDrained();
  }

  function onClose(): void {
    broken = true;
    pendingWrites = 0;
    pendingErrorEmit = false;
    stream.off('close', onClose);
    detachErrorNow();
    onBroken();
  }

  if (hasEvents) {
    stream.on('error', onError);
    stream.on('close', onClose);
  }

  return {
    write(response: JsonRpcResponse): void {
      if (broken || stream.destroyed === true || stream.writableEnded === true) {
        broken = true;
        if (hasEvents && stream.destroyed === true) {
          pendingErrorEmit = true;
          scheduleErrorDetach();
        }
        onBroken();
        return;
      }
      const payload = `${JSON.stringify(response)}\n`;
      let tracked = false;
      try {
        if (supportsWriteCallback) {
          pendingWrites += 1;
          tracked = true;
          stream.write(payload, (err) => {
            pendingWrites = Math.max(0, pendingWrites - 1);
            if (err) {
              broken = true;
              // Node invokes write callbacks before emitErrorCloseNT emits 'error' on nextTick.
              pendingErrorEmit = true;
              onBroken();
              scheduleErrorDetach();
              return;
            }
            detachErrorIfDrained();
          });
        } else {
          if (hasEvents) pendingErrorEmit = true;
          stream.write(payload);
          if (hasEvents) scheduleErrorDetach();
        }
      } catch {
        if (tracked) pendingWrites = Math.max(0, pendingWrites - 1);
        broken = true;
        onBroken();
      }
    },
    onServerClosed(): void {
      serverClosed = true;
      if (hasEvents) {
        stream.off('close', onClose);
        if (stream.destroyed === true && !broken) {
          pendingErrorEmit = true;
          scheduleErrorDetach();
          return;
        }
        detachErrorIfDrained();
      }
    },
  };
}

type ParsedLine =
  | { readonly kind: 'request'; readonly request: JsonRpcRequest }
  | { readonly kind: 'error'; readonly error: JsonRpcErrorBody }
  | { readonly kind: 'blank' };

function parseRpcLine(line: string): ParsedLine {
  if (Buffer.byteLength(line, 'utf8') > MAX_RPC_LINE_BYTES) {
    return { kind: 'error', error: { code: PARSE_ERROR, message: 'Frame exceeds limit' } };
  }
  const trimmed = line.trim();
  if (trimmed.length === 0) return { kind: 'blank' };
  let raw: unknown;
  try {
    raw = JSON.parse(trimmed);
  } catch {
    return { kind: 'error', error: { code: PARSE_ERROR, message: 'Parse error' } };
  }
  if (!isRecord(raw) || raw.jsonrpc !== '2.0' || typeof raw.method !== 'string') {
    return { kind: 'error', error: { code: INVALID_REQUEST, message: 'Invalid Request' } };
  }
  const id = raw.id;
  if (id !== undefined && id !== null && typeof id !== 'string' && !isFiniteNum(id)) {
    return { kind: 'error', error: { code: INVALID_REQUEST, message: 'Invalid Request' } };
  }
  return { kind: 'request', request: { id, method: raw.method, params: isRecord(raw.params) ? raw.params : {} } };
}

/** Newline-delimited JSON-RPC 2.0 over stdio; stdout carries protocol frames only. */
export function startStdioRpcServer(options: {
  readonly stdin: NodeJS.ReadableStream;
  readonly stdout: NodeJS.WritableStream;
  readonly handleRequest: JsonRpcHandler;
}): StdioRpcServerHandle {
  const { stdin, stdout, handleRequest } = options;
  const stdinStream = stdin as InspectableReadableStream;
  const decoder = new StringDecoder('utf8');
  let buffer = '';
  let oversized = false;
  let stopped = false;
  let resolveClosed: () => void = () => undefined;
  const closed = new Promise<void>((resolve) => {
    resolveClosed = resolve;
  });

  const writer = createSafeFrameWriter(stdout, () => close());

  const dispatch = (line: string): void => {
    const parsed = parseRpcLine(line);
    if (parsed.kind === 'blank') return;
    if (parsed.kind === 'error') {
      writer.write({ jsonrpc: '2.0', id: null, error: parsed.error });
      return;
    }
    const { request } = parsed;
    // Notifications carry no id and must not be answered.
    if (request.id === undefined) return;
    try {
      writer.write({ jsonrpc: '2.0', id: request.id, result: handleRequest(request.method, request.params) });
    } catch (err) {
      const code = err instanceof JsonRpcError ? err.code : INTERNAL_ERROR;
      const message = err instanceof Error ? err.message : 'Internal error';
      writer.write({ jsonrpc: '2.0', id: request.id, error: { code, message } });
    }
  };

  const onData = (chunk: Buffer | string): void => {
    if (stopped) return;
    const text = typeof chunk === 'string' ? chunk : decoder.write(chunk);
    let cursor = 0;
    while (cursor < text.length) {
      if (stopped) return;
      const nl = text.indexOf('\n', cursor);
      if (nl === -1) {
        const tail = text.slice(cursor);
        if (!oversized && Buffer.byteLength(buffer + tail, 'utf8') > MAX_RPC_LINE_BYTES) {
          buffer = '';
          oversized = true;
        } else if (!oversized) {
          buffer += tail;
        }
        return;
      }
      const segment = text.slice(cursor, nl);
      cursor = nl + 1;
      if (oversized) {
        oversized = false;
        buffer = '';
        writer.write({ jsonrpc: '2.0', id: null, error: { code: PARSE_ERROR, message: 'Frame exceeds limit' } });
        continue;
      }
      const line = buffer + segment;
      buffer = '';
      dispatch(line);
    }
  };

  const close = (): void => {
    if (stopped) return;
    stopped = true;
    stdin.off('data', onData);
    stdin.off('end', onEnd);
    stdin.off('error', onAbort);
    stdin.off('close', onAbort);
    // Undo `resume()` and unref so an open host pipe never keeps the process alive.
    stdin.pause();
    if (typeof stdinStream.unref === 'function') stdinStream.unref();
    writer.onServerClosed();
    resolveClosed();
  };

  function onEnd(): void {
    onData(`${decoder.end()}\n`);
    close();
  }

  function onAbort(): void {
    buffer = '';
    close();
  }

  if (stdinStream.readableEnded === true || stdinStream.destroyed === true) {
    close();
    return { close, closed };
  }

  stdin.on('data', onData);
  stdin.on('end', onEnd);
  stdin.on('error', onAbort);
  stdin.on('close', onAbort);
  stdin.resume();
  return { close, closed };
}
