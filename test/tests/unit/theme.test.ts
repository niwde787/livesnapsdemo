import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';

const css = readFileSync('index.css', 'utf8');

function blockVars(selectorRe: RegExp): Set<string> {
  const m = selectorRe.exec(css);
  if (!m) throw new Error('block not found: ' + selectorRe);
  const start = css.indexOf('{', m.index);
  const end = css.indexOf('}', start);
  return new Set([...css.slice(start, end).matchAll(/(--[a-z0-9-]+)\s*:/gi)].map(x => x[1]));
}

describe('Game Day theme', () => {
  it('defines every variable the dark theme defines', () => {
    const dark = blockVars(/:root,\s*\[data-theme="dark"\]\s*\{/);
    const gameday = blockVars(/\[data-theme="gameday"\]\s*\{/);
    expect(dark.size).toBeGreaterThan(10);
    const missing = [...dark].filter(v => !gameday.has(v));
    expect(missing).toEqual([]);
  });
  it('is listed in the settings theme picker', () => {
    const src = readFileSync('components/SettingsModal.tsx', 'utf8');
    expect(src).toMatch(/value:\s*'gameday',\s*label:\s*'Game Day'/);
  });
});
