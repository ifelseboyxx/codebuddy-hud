import { chmodSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT: string = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function createTempDirTracker(): {
  makeTempDir: (prefix: string) => string;
  cleanup: () => void;
} {
  const dirs: string[] = [];

  const restoreWritableDirs = (dirPath: string): void => {
    try {
      chmodSync(dirPath, 0o755);
      for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
        if (entry.isDirectory() && !entry.isSymbolicLink()) {
          restoreWritableDirs(path.join(dirPath, entry.name));
        }
      }
    } catch {
      // Ignore transient cleanup errors before rmSync.
    }
  };

  return {
    makeTempDir(prefix: string): string {
      const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
      dirs.push(dir);
      return dir;
    },
    cleanup(): void {
      while (dirs.length > 0) {
        const dir = dirs.pop();
        if (dir) {
          restoreWritableDirs(dir);
          rmSync(dir, { recursive: true, force: true });
        }
      }
    },
  };
}

export function writeJson(filePath: string, data: unknown): void {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
}
