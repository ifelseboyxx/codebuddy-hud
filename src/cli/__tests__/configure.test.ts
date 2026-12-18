import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { it } from 'node:test';

import { configureHud } from '../configure.ts';

void it('appends an enabled line without reordering existing lines or duplicating a repeated toggle', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codebuddy-hud-configure-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'config.json');
  fs.writeFileSync(file, JSON.stringify({ lines: ['todos', 'identity'] }));
  const config = configureHud(file, { enable: ['tools', 'todos'], disable: [], set: [], reset: false });
  assert.deepEqual(config.lines, ['todos', 'identity', 'tools']);
});
