import path from 'node:path';

export function toPosixPath(relPath: string): string {
  return relPath.split(path.sep).join('/');
}
