import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { DEFAULT_TERM_WIDTH } from '../../domain/config.ts';
import { colorDepth, resolveTermWidth } from '../terminal.ts';

void describe('resolveTermWidth', () => {
  void it('prefers the override, then the live terminal, then COLUMNS, then the default', () => {
    assert.equal(resolveTermWidth({ CODEBUDDY_HUD_WIDTH: '90', COLUMNS: '70' }, 80), 90);
    assert.equal(resolveTermWidth({ COLUMNS: '70' }, 80), 80);
    assert.equal(resolveTermWidth({ COLUMNS: '70' }, undefined), 70);
    assert.equal(resolveTermWidth({ CODEBUDDY_HUD_WIDTH: 'wide' }, undefined), DEFAULT_TERM_WIDTH);
  });

  void it('honors narrow COLUMNS just like the live terminal and explicit override', () => {
    assert.equal(resolveTermWidth({ CODEBUDDY_HUD_WIDTH: '7' }, undefined), 7);
    assert.equal(resolveTermWidth({}, 7), 7);
    assert.equal(resolveTermWidth({ COLUMNS: '7' }, undefined), 7);
  });

  void it('uses the full width because the host draws the rows flush left', () => {
    assert.equal(resolveTermWidth({}, 80), 80);
  });
});

void describe('colorDepth', () => {
  void it('uses truecolor only when COLORTERM advertises it, else xterm-256', () => {
    assert.equal(colorDepth({ COLORTERM: 'truecolor' }), 'truecolor');
    assert.equal(colorDepth({ COLORTERM: '24bit' }), 'truecolor');
    assert.equal(colorDepth({ COLORTERM: 'yes', TERM: 'xterm-256color' }), 'ansi256');
    assert.equal(colorDepth({}), 'ansi256');
  });

  void it('turns color off for NO_COLOR and dumb terminals', () => {
    assert.equal(colorDepth({ NO_COLOR: '1', COLORTERM: 'truecolor' }), 'none');
    assert.equal(colorDepth({ TERM: 'dumb', COLORTERM: 'truecolor' }), 'none');
  });
});
