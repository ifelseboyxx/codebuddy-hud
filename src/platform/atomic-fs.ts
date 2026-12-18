import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { errorMessage } from '../domain/guards.ts';

const DIR_MODE = 0o700;
const FILE_MODE = 0o600;

export function ensureHudDirectory(dir: string): void {
  const stat = requireDirectoryIfPresent(dir);
  if (!stat) {
    fs.mkdirSync(dir, { recursive: true, mode: DIR_MODE });
    return;
  }
  if (process.platform === 'win32' || (stat.mode & 0o777) === DIR_MODE) return;

  // A pathname could be replaced by a link between lstat and chmod.
  const fd = fs.openSync(dir, fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
  try {
    fs.fchmodSync(fd, DIR_MODE);
  } finally {
    fs.closeSync(fd);
  }
}

/** Writes via a sibling temp file + rename so concurrent readers never see a partial file. */
export function writeFileAtomic(filePath: string, content: string, host?: { settingsMode: number }): void {
  const dir = path.dirname(filePath);
  if (host) {
    requireDirectoryIfPresent(dir);
    fs.mkdirSync(dir, { recursive: true, mode: DIR_MODE });
  } else {
    ensureHudDirectory(dir);
  }
  const tmp = `${filePath}.tmp.${process.pid}.${randomBytes(6).toString('hex')}`;
  try {
    fs.writeFileSync(tmp, content, { mode: host?.settingsMode ?? FILE_MODE });
    fs.renameSync(tmp, filePath);
  } catch (error) {
    fs.rmSync(tmp, { force: true });
    throw error;
  }
}

/** Hot-path read: any failure (missing, unreadable, invalid JSON) is `null`. */
export function readJsonQuiet(filePath: string): unknown {
  return withRegularFile(filePath, (fd) => JSON.parse(fs.readFileSync(fd, 'utf8')) as unknown);
}

export function requireDirectoryIfPresent(dir: string): fs.Stats | undefined {
  const stat = fs.lstatSync(dir, { throwIfNoEntry: false });
  if (stat && !stat.isDirectory()) throw new Error(`Refusing to use ${dir}: not a real directory`);
  return stat;
}

export function readJsonStrict(filePath: string): unknown {
  let text: string;
  try {
    const stat = fs.lstatSync(filePath, { throwIfNoEntry: false });
    if (stat === undefined) return undefined;
    if (!stat.isFile()) throw new Error('expected a regular file, not a symlink or special file');
    text = new TextDecoder('utf-8', { fatal: true }).decode(fs.readFileSync(filePath));
  } catch (error) {
    throw new Error(`Cannot read ${filePath}: ${errorMessage(error)}`);
  }
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    throw new Error(`Refusing to modify ${filePath}: invalid JSON (${errorMessage(error)})`);
  }
}

/** Returns `lstatSync` metadata or `null` when missing/unreadable. */
export function statLinkQuietSync(filePath: string): fs.Stats | null {
  try {
    return fs.lstatSync(filePath);
  } catch {
    return null;
  }
}

/** Fail-closed `realpathSync`: returns `null` if any segment cannot be resolved. */
export function realpathStrictSync(filePath: string): string | null {
  try {
    return fs.realpathSync(filePath);
  } catch {
    return null;
  }
}

export function withRegularFile<T>(filePath: string, read: (fd: number, stat: fs.Stats) => T): T | null {
  const preStat = statLinkQuietSync(filePath);
  if (preStat === null || preStat.isSymbolicLink() || !preStat.isFile()) {
    return null;
  }
  let flags = fs.constants.O_RDONLY;
  if (process.platform !== 'win32') {
    if (typeof fs.constants.O_NOFOLLOW === 'number') flags |= fs.constants.O_NOFOLLOW;
    if (typeof fs.constants.O_NONBLOCK === 'number') flags |= fs.constants.O_NONBLOCK;
  }
  let fd: number | null = null;
  try {
    fd = fs.openSync(filePath, flags);
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.dev !== preStat.dev || stat.ino !== preStat.ino) {
      return null;
    }
    return read(fd, stat);
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore close errors on read-only handles.
      }
    }
  }
}

export function readRegularFileBounded(filePath: string, maxBytes: number): Buffer | null {
  return withRegularFile(filePath, (fd, stat) => {
    if (stat.size > maxBytes) return null;
    if (stat.size === 0) return Buffer.alloc(0);
    const buf = Buffer.allocUnsafe(stat.size);
    let offset = 0;
    while (offset < stat.size) {
      const read = fs.readSync(fd, buf, offset, stat.size - offset, offset);
      if (read <= 0) break;
      offset += read;
    }
    return offset === stat.size ? buf : buf.subarray(0, offset);
  });
}
