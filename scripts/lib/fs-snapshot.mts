import { randomBytes } from 'node:crypto';
import {
  chmodSync,
  closeSync,
  constants as fsConstants,
  fchmodSync,
  lstatSync,
  openSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  type Stats,
} from 'node:fs';

import { getErrCode } from '../../src/domain/guards.ts';

const POSIX_MODE_MASK = 0o777;

export type EntrySnapshotSync =
  | { readonly filePath: string; readonly kind: 'missing' }
  | { readonly filePath: string; readonly kind: 'symlink'; readonly linkTarget: string }
  | { readonly filePath: string; readonly kind: 'file'; readonly content: Buffer; readonly mode?: number };

export function lstatIfPresentSync(filePath: string): Stats | null {
  try {
    return lstatSync(filePath);
  } catch (err) {
    const code = getErrCode(err);
    if (code === 'ENOENT' || code === 'ENOTDIR') return null;
    throw err;
  }
}

function tempPathFor(filePath: string): string {
  return `${filePath}.tmp.${process.pid}.${randomBytes(8).toString('hex')}`;
}

/** Writes a sibling temp file without following symlinks, then renames it over the target. */
export function writeBufferAtomicSync(filePath: string, content: Buffer | string, mode?: number): void {
  const tmpPath = tempPathFor(filePath);
  let flags = fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL;
  if (process.platform !== 'win32' && typeof fsConstants.O_NOFOLLOW === 'number') flags |= fsConstants.O_NOFOLLOW;
  try {
    const fd = openSync(tmpPath, flags, mode ?? 0o666);
    try {
      writeFileSync(fd, content);
      if (mode !== undefined && process.platform !== 'win32') fchmodSync(fd, mode);
    } finally {
      closeSync(fd);
    }
    renameSync(tmpPath, filePath);
  } catch (err) {
    rmSync(tmpPath, { force: true });
    throw err;
  }
}

function writeSymlinkAtomicSync(filePath: string, linkTarget: string): void {
  const tmpPath = tempPathFor(filePath);
  try {
    symlinkSync(linkTarget, tmpPath);
    renameSync(tmpPath, filePath);
  } catch (err) {
    rmSync(tmpPath, { force: true });
    throw err;
  }
}

export function captureEntrySnapshotSync(
  filePath: string,
  nonFileErrorPrefix: string = 'Refusing to overwrite or remove non-file entry',
): EntrySnapshotSync {
  const st = lstatIfPresentSync(filePath);
  if (!st) return { filePath, kind: 'missing' };
  if (st.isSymbolicLink()) return { filePath, kind: 'symlink', linkTarget: readlinkSync(filePath) };
  if (st.isFile()) return { filePath, kind: 'file', content: readFileSync(filePath), mode: st.mode & POSIX_MODE_MASK };
  throw new Error(`${nonFileErrorPrefix}: ${filePath}`);
}

export function restoreEntrySnapshotSync(snap: EntrySnapshotSync | null): void {
  if (!snap) return;
  if (snap.kind === 'missing') {
    if (lstatIfPresentSync(snap.filePath) !== null) rmSync(snap.filePath, { force: true });
    return;
  }
  if (snap.kind === 'symlink') {
    const cur = lstatIfPresentSync(snap.filePath);
    if (cur?.isSymbolicLink() && readlinkSync(snap.filePath) === snap.linkTarget) return;
    writeSymlinkAtomicSync(snap.filePath, snap.linkTarget);
    return;
  }
  const cur = lstatIfPresentSync(snap.filePath);
  if (cur?.isFile() && readFileSync(snap.filePath).equals(snap.content)) {
    if (snap.mode !== undefined && process.platform !== 'win32' && (cur.mode & POSIX_MODE_MASK) !== snap.mode) {
      chmodSync(snap.filePath, snap.mode);
    }
    return;
  }
  writeBufferAtomicSync(snap.filePath, snap.content, snap.mode);
}
