// @vitest-environment jsdom
// Behaviour tests for the Wave 1 fixes inside GameStateProvider, with Firebase stubbed.
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, cleanup } from '@testing-library/react';

// ---- Firebase stub -----------------------------------------------------------
const fb = vi.hoisted(() => {
  const state = {
    settingsCb: null as null | ((s: any) => void),
    gameCbs: new Map<string, (r: any) => void>(),
    saves: [] as { week: string; state: any }[],
    deletedPlays: [] as any[],
    savedPlays: [] as any[],
    dbWrites: 0,
  };
  const chain: any = {
    collection: () => chain, doc: () => chain, limit: () => chain,
    get: () => { return Promise.resolve({ exists: false, empty: true, data: () => ({}), docs: [] }); },
    set: () => { state.dbWrites++; return Promise.resolve(); },
    update: () => { state.dbWrites++; return Promise.resolve(); },
    delete: () => { state.dbWrites++; return Promise.resolve(); },
  };
  return { state, chain };
});

vi.mock('../../firebase', () => ({
  db: { collection: () => fb.chain, batch: () => ({ set() {}, update() {}, delete() {}, commit: () => Promise.resolve() }) },
  firestore: { FieldValue: { delete: () => 'DEL', arrayUnion: (x: any) => x, serverTimestamp: () => 'TS' } },
  listenToUserSettings: (_uid: string, cb: (s: any) => void) => { fb.state.settingsCb = cb; return () => {}; },
  listenToGameState: (_uid: string, week: string, cb: (r: any) => void) => { fb.state.gameCbs.set(week, cb); return () => { fb.state.gameCbs.delete(week); }; },
  saveGameStateToFirebase: vi.fn((_uid: string, week: string, state: any) => { fb.state.saves.push({ week, state }); return Promise.resolve(); }),
  savePlay: vi.fn((_u: string, _w: string, play: any) => { fb.state.savedPlays.push(play); return Promise.resolve(); }),
  deletePlay: vi.fn((_u: string, _w: string, play: any) => { fb.state.deletedPlays.push(play); return Promise.resolve(); }),
  saveUserSettingsToFirebase: vi.fn(() => Promise.resolve()),
  saveSchedule: vi.fn(() => Promise.resolve()),
  addPlayerToAllWeeks: vi.fn(), updatePlayerInAllWeeks: vi.fn(), updateRosterForAllWeeks: vi.fn(), deletePlayerFromAllWeeks: vi.fn(),
  signOut: vi.fn(() => Promise.resolve()), resetPlaysForWeek: vi.fn(() => Promise.resolve()), markWalkthroughCompleted: vi.fn(() => Promise.resolve()),
  deleteWeekCompletely: vi.fn(() => Promise.resolve()), deleteAllPlaysForWeek: vi.fn(() => Promise.resolve()),
  removeWeekFromSchedule: vi.fn(() => Promise.resolve()), saveWeekResult: vi.fn(() => Promise.resolve()), clearWeekResult: vi.fn(() => Promise.resolve()), isWeekIdUnused: vi.fn(() => Promise.resolve(true)),
}));

import { GameStateProvider, useGameState } from '../../contexts/GameStateContext';

let ctx: any = null;
/** Advance fake time one second at a time, letting React render between ticks like a browser. */
async function tick(seconds: number) {
  for (let i = 0; i < seconds; i++) {
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  }
}
const Probe: React.FC = () => { ctx = useGameState(); return null; };

const PLAYERS = [{ id: '1', name: 'Smith, Jo', jerseyNumber: 22, position: 'RB', status: 'Playing', offensePlayCount: 0, defensePlayCount: 0, specialTeamsPlayCount: 0, timeOnField: 0 }];
const weekData = (extra: any = {}) => ({
  players: PLAYERS, currentLineups: {}, ourScore: 0, opponentScore: 0, currentQuarter: 1, gameTime: 600,
  isClockRunning: false, homeTimeouts: 3, awayTimeouts: 3, possession: 'home', depthChart: {}, playHistory: [], ...extra,
});

async function mountCoach(readOnly = false) {
  render(<GameStateProvider user={{ uid: 'coach1' }} initialShowWalkthrough={false} readOnly={readOnly}><Probe /></GameStateProvider>);
  await act(async () => {
    fb.state.settingsCb!({
      role: 'coach', teamName: 'Eagles', roster: PLAYERS,
      schedule: { weeks: ['WK1', 'WK2'], dates: { WK1: '2020-01-04', WK2: '2020-01-11' }, opponents: { WK1: 'Hawks', WK2: 'Owls' }, homeAway: {}, results: {} },
    });
  });
  // The settings listener selects the last past week (WK2). Deliver its first snapshot.
  await act(async () => { fb.state.gameCbs.get(ctx.selectedWeek)!({ data: weekData(), source: 'init' }); });
  await act(async () => { await vi.advanceTimersByTimeAsync(600); }); // initial-load guard (500 ms)
}

beforeEach(() => {
  vi.useFakeTimers();
  globalThis.fetch = vi.fn(() => Promise.resolve({ text: () => Promise.resolve('') })) as any;
  fb.state.saves.length = 0; fb.state.deletedPlays.length = 0; fb.state.savedPlays.length = 0; fb.state.dbWrites = 0;
  fb.state.gameCbs.clear();
  ctx = null;
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('LOG-04: autosave while the game clock runs', () => {
  it('saves a possession change within a few seconds while the clock is running', async () => {
    await mountCoach();
    expect(ctx.isWeekLoading).toBe(false);
    await act(async () => { ctx.handleToggleClock(); });
    await tick(10);
    const savesBefore = fb.state.saves.length;
    await act(async () => { ctx.handlePossessionChange('away'); });
    await tick(4); // clock keeps ticking
    const newSaves = fb.state.saves.slice(savesBefore);
    expect(newSaves.length).toBe(1);
    expect(newSaves[0].state.possession).toBe('away');
    expect(newSaves[0].state.isClockRunning).toBe(true);
    // Saved with the live game time (about 14 s off the 10:00 clock), not a stale value.
    expect(newSaves[0].state.gameTime).toBeLessThanOrEqual(600 - 13);
  });

  it('clock ticks alone do not cause a save every 3.5 s', async () => {
    await mountCoach();
    await act(async () => { ctx.handleToggleClock(); });
    await tick(5);
    const afterStart = fb.state.saves.length; // one save for the clock starting
    await tick(30);
    expect(fb.state.saves.length).toBe(afterStart);
  });

  it('a pending change is written immediately when the week changes', async () => {
    await mountCoach();
    const week = ctx.selectedWeek;
    await act(async () => { ctx.handlePossessionChange('away'); });
    await act(async () => { await vi.advanceTimersByTimeAsync(500); }); // well before 3.5 s
    const other = week === 'WK1' ? 'WK2' : 'WK1';
    await act(async () => { ctx.handleWeekChange(other); });
    const flushed = fb.state.saves.find(s => s.week === week && s.state.possession === 'away');
    expect(flushed).toBeTruthy();
  });
});

describe('W1-R-01: a change undone before it saved is never written', () => {
  it('home -> away -> home, then the app is hidden: nothing stale is saved', async () => {
    await mountCoach();
    await act(async () => { ctx.handlePossessionChange('away'); });
    await act(async () => { ctx.handlePossessionChange('home'); });
    await tick(5);
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    expect(fb.state.saves.find(s => s.state.possession === 'away')).toBeUndefined();
  });
});

describe('LOG-01: undo is scoped to the current week', () => {
  it('switching weeks clears undo, so Undo cannot delete another game\'s play', async () => {
    await mountCoach();
    await act(async () => { ctx.scoreboardProps.onScoreChange(7, 0); }); // pushes an undo entry
    expect(ctx.undoStack.length).toBe(1);
    const other = ctx.selectedWeek === 'WK1' ? 'WK2' : 'WK1';
    await act(async () => { ctx.handleWeekChange(other); });
    await act(async () => {
      fb.state.gameCbs.get(other)!({ data: weekData({ playHistory: [{ timestamp: 111, type: 'Offense', playerIds: [], quarter: 1, gameTime: '9:00', playResult: 'Run', yardsGained: 3, formationName: 'I', startYardLine: 30, down: 1, distance: 10 }] }), source: 'init' });
    });
    expect(ctx.undoStack.length).toBe(0);
    await act(async () => { ctx.handleUndo(); });
    expect(fb.state.deletedPlays.length).toBe(0);
  });
});

describe('Wave 0 / SEC-04: read-only (Gamecast viewer) never writes', () => {
  it('no autosave, no clock, no lookups when a viewer watches', async () => {
    await mountCoach(true);
    await act(async () => { ctx.handlePossessionChange('away'); });
    await act(async () => { ctx.handleToggleClock(); });
    await tick(10);
    expect(fb.state.saves.length).toBe(0);
    expect(ctx.gameTime).toBe(600); // clock does not tick for viewers
    expect(fb.state.dbWrites).toBe(0);
  });
});

describe('LOG-11: the clock uses real elapsed time', () => {
  it('a tablet that sleeps for 60 s shows the right time when it wakes', async () => {
    await mountCoach();
    await act(async () => { ctx.handleToggleClock(); });
    await tick(2);
    const before = ctx.gameTime;
    // Sleep: no timers fire for 60 s, but the wall clock moves on.
    vi.setSystemTime(Date.now() + 60_000);
    await tick(1);
    expect(before - ctx.gameTime).toBeGreaterThanOrEqual(60);
    expect(before - ctx.gameTime).toBeLessThanOrEqual(62);
  });

  it('the running clock and its anchor are saved for viewers', async () => {
    await mountCoach();
    await act(async () => { ctx.handleToggleClock(); });
    await tick(4);
    const saved = fb.state.saves[fb.state.saves.length - 1].state;
    expect(saved.isClockRunning).toBe(true);
    expect(saved.clockAnchor).toMatchObject({ value: 600 });
  });

  it('stopping the clock saves it as stopped with no anchor', async () => {
    await mountCoach();
    await act(async () => { ctx.handleToggleClock(); });
    await tick(4);
    await act(async () => { ctx.handleToggleClock(); });
    await tick(4);
    const saved = fb.state.saves[fb.state.saves.length - 1].state;
    expect(saved.isClockRunning).toBe(false);
    expect(saved.clockAnchor).toBeNull();
  });
});

describe('W0-R-12: Gamecast viewers see the clock run', () => {
  it('ticks locally from the coach\'s saved anchor, without writing', async () => {
    render(<GameStateProvider user={{ uid: 'coach1' }} initialShowWalkthrough={false} readOnly><Probe /></GameStateProvider>);
    await act(async () => {
      fb.state.settingsCb!({ role: 'coach', teamName: 'Eagles', roster: PLAYERS, schedule: { weeks: ['WK1'], dates: { WK1: '2020-01-04' }, opponents: {}, homeAway: {}, results: {} } });
    });
    const now = Date.now();
    await act(async () => {
      fb.state.gameCbs.get(ctx.selectedWeek)!({ data: weekData({ gameTime: 500, isClockRunning: true, clockAnchor: { since: now - 10_000, value: 500 } }), source: 'init' });
    });
    await tick(5);
    expect(ctx.gameTime).toBeGreaterThanOrEqual(484);
    expect(ctx.gameTime).toBeLessThanOrEqual(486);
    expect(fb.state.saves.length).toBe(0);
  });
});

describe('W1-R-07: a stale "running" flag is cleared on the coach\'s reload', () => {
  it('saves isClockRunning false when the stored flag was left true', async () => {
    render(<GameStateProvider user={{ uid: 'coach1' }} initialShowWalkthrough={false}><Probe /></GameStateProvider>);
    await act(async () => {
      fb.state.settingsCb!({ role: 'coach', teamName: 'Eagles', roster: PLAYERS, schedule: { weeks: ['WK1'], dates: { WK1: '2020-01-04' }, opponents: {}, homeAway: {}, results: {} } });
    });
    await act(async () => {
      fb.state.gameCbs.get(ctx.selectedWeek)!({ data: weekData({ isClockRunning: true, clockAnchor: { since: Date.now() - 999_000, value: 400 } }), source: 'init' });
    });
    await tick(5);
    const saved = fb.state.saves[fb.state.saves.length - 1]?.state;
    expect(saved?.isClockRunning).toBe(false);
    expect(ctx.isClockRunning).toBe(false);
  });
});

describe('LOG-16 / LOG-18: edits stick', () => {
  it('a deleted player disappears from the week right away and is not saved back', async () => {
    await mountCoach();
    await act(async () => { await ctx.handleDeletePlayer('1'); });
    expect(ctx.players.find((p: any) => p.id === '1')).toBeUndefined();
    await act(async () => { ctx.handlePossessionChange('away'); });
    await tick(4);
    const last = fb.state.saves[fb.state.saves.length - 1].state;
    expect(last.players.find((p: any) => p.id === '1')).toBeUndefined();
  });

  it('a score typed in Edit Play is kept as a manual adjustment on that play', async () => {
    await mountCoach();
    const play = { timestamp: 500, type: 'Offense', playerIds: [], quarter: 1, gameTime: '9:00', playResult: 'Run', yardsGained: 3, formationName: 'I', startYardLine: 30, down: 1, distance: 10, ourScore: 0, opponentScore: 0 };
    await act(async () => { fb.state.gameCbs.get(ctx.selectedWeek)!({ data: weekData({ playHistory: [play] }), source: 'plays' }); });
    await act(async () => { ctx.handleEditPlay(0); });
    await act(async () => { ctx.handleSaveEditedPlay(new Set(), [], 'I', { playResult: 'Run', ourScore: 7, opponentScore: 0 }); });
    const saved = fb.state.savedPlays[fb.state.savedPlays.length - 1];
    expect(saved.manualOurScoreAdjustment).toBe(7);
    expect(saved.manualOpponentScoreAdjustment).toBe(0);
  });
});

describe('W2-R-07: opening a week does not write to it', () => {
  it('no save when nothing changed, even if the week has no depth chart of its own', async () => {
    await mountCoach();
    await tick(6);
    expect(fb.state.saves.length).toBe(0);
  });

  async function openWeek(data: any) {
    render(<GameStateProvider user={{ uid: 'coach1' }} initialShowWalkthrough={false}><Probe /></GameStateProvider>);
    await act(async () => {
      fb.state.settingsCb!({ role: 'coach', teamName: 'Eagles', roster: PLAYERS, schedule: { weeks: ['WK1'], dates: { WK1: '2020-01-04' }, opponents: {}, homeAway: {}, results: {} } });
    });
    await act(async () => { fb.state.gameCbs.get(ctx.selectedWeek)!({ data: weekData(data), source: 'init' }); });
  }

  it('R2-01: a second coach device leaves the running clock alone and keeps it running in its saves', async () => {
    const since = Date.now() - 20_000;
    await openWeek({ gameTime: 500, isClockRunning: true, clockAnchor: { since, value: 500, by: 'other-tablet' } });
    await tick(6);
    expect(ctx.isClockRunning).toBe(false);             // B does not run (or end) the quarter
    expect(fb.state.saves.length).toBe(0);              // and opening the week writes nothing
    await act(async () => { ctx.handlePossessionChange('away'); });
    await tick(4);
    const saved = fb.state.saves[fb.state.saves.length - 1].state;
    expect(saved.isClockRunning).toBe(true);            // the scoring tablet's clock keeps running
    expect(saved.clockAnchor).toMatchObject({ since, value: 500, by: 'other-tablet' });
  });

  it('R2-01: when the scoring tablet stops the clock, the second device does not restart it', async () => {
    const since = Date.now() - 20_000;
    await openWeek({ gameTime: 500, isClockRunning: true, clockAnchor: { since, value: 500, by: 'other-tablet' } });
    await tick(1);
    await act(async () => { fb.state.gameCbs.get(ctx.selectedWeek)!({ data: weekData({ gameTime: 195, isClockRunning: false, clockAnchor: null }), source: 'week' }); });
    await act(async () => { ctx.handlePossessionChange('away'); });
    await tick(4);
    const saved = fb.state.saves[fb.state.saves.length - 1].state;
    expect(saved.isClockRunning).toBe(false);
    expect(saved.clockAnchor).toBeNull();
  });

  it('R2-01: the tab that started the clock resumes it after a reload', async () => {
    const mine = sessionStorage.getItem('livesnaps.clockId')!;
    expect(mine).toBeTruthy();
    const since = Date.now() - 20_000;
    await openWeek({ gameTime: 500, isClockRunning: true, clockAnchor: { since, value: 500, by: mine } });
    await tick(6);
    expect(ctx.isClockRunning).toBe(true);
    expect(ctx.gameTime).toBeGreaterThanOrEqual(473);
    expect(ctx.gameTime).toBeLessThanOrEqual(475);
    expect(fb.state.saves.find(s => s.state.isClockRunning === false)).toBeUndefined();
  });

  it('R3-01: a second device shows the running time, and Start continues from it', async () => {
    const since = Date.now() - 200_000;
    await openWeek({ gameTime: 500, isClockRunning: true, clockAnchor: { since, value: 500, by: 'other-tablet' } });
    await tick(2);
    expect(ctx.gameTime).toBeGreaterThanOrEqual(297);
    expect(ctx.gameTime).toBeLessThanOrEqual(299);
    expect(fb.state.saves.length).toBe(0);
    await act(async () => { ctx.handleToggleClock(); });
    await tick(4);
    const saved = fb.state.saves[fb.state.saves.length - 1].state;
    expect(saved.clockAnchor.value).toBeLessThanOrEqual(299);
    expect(saved.clockAnchor.by).toBe(sessionStorage.getItem('livesnaps.clockId'));
  });

  it('R2-05: a clock that ran out while the app was closed shows 0:00', async () => {
    await openWeek({ gameTime: 300, isClockRunning: true, clockAnchor: { since: Date.now() - 900_000, value: 300, by: 'x' } });
    await tick(2);
    expect(ctx.isClockRunning).toBe(false);
    expect(ctx.gameTime).toBe(0);
  });
});

describe('W2-R-04: Reset Week resets the score too', () => {
  it('the next save after a reset does not write the old score back', async () => {
    globalThis.confirm = () => true;
    await mountCoach();
    await act(async () => { ctx.scoreboardProps.onScoreChange(6, 0); });
    await act(async () => { await ctx.handleResetWeek(); });
    expect(ctx.ourScore).toBe(0);
    await act(async () => { ctx.handlePossessionChange('away'); });
    await tick(4);
    const last = fb.state.saves[fb.state.saves.length - 1].state;
    expect(last.ourScore).toBe(0);
  });
});

import EditPlayModal from '../../components/EditPlayModal';

describe('W2-R-01: editing a play keeps its manual score adjustment', () => {
  it('saving from the real Edit Play window without touching the score keeps the +7', async () => {
    const root = document.createElement('div'); root.id = 'modal-root'; document.body.appendChild(root);
    let editor: any = null;
    const Editor: React.FC = () => { editor = useGameState(); return editor.editingPlayIndex !== null ? <EditPlayModal /> : null; };
    render(<GameStateProvider user={{ uid: 'coach1' }} initialShowWalkthrough={false}><Probe /><Editor /></GameStateProvider>);
    await act(async () => {
      fb.state.settingsCb!({ role: 'coach', teamName: 'Eagles', roster: PLAYERS, schedule: { weeks: ['WK1'], dates: { WK1: '2020-01-04' }, opponents: {}, homeAway: {}, results: {} } });
    });
    // A run whose score the coach corrected (+7 manual adjustment), with a player on the field.
    const manual = { timestamp: 700, type: 'Offense', playerIds: ['1'], lineup: ['1'], quarter: 1, gameTime: '9:00', playResult: 'Run', formationName: 'Pro Set', yardsGained: 4, startYardLine: 25, down: 1, distance: 10, manualOurScoreAdjustment: 7, ourScore: 7, opponentScore: 0 };
    await act(async () => { fb.state.gameCbs.get(ctx.selectedWeek)!({ data: weekData({ playHistory: [manual] }), source: 'init' }); });
    await tick(1);
    await act(async () => { ctx.handleEditPlay(0); });
    const save = Array.from(document.querySelectorAll('button')).find(b => /save/i.test(b.textContent || ''));
    expect(save).toBeTruthy();
    await act(async () => { save!.click(); });
    const saved = fb.state.savedPlays[fb.state.savedPlays.length - 1];
    expect(saved).toBeTruthy();
    expect(saved.manualOurScoreAdjustment).toBe(7);
    root.remove();
  });
});

describe('R2-04: a play edited into an accepted penalty uses the new penalty meaning', () => {
  it('marks it signed so "penalty on offense" moves the ball back', async () => {
    await mountCoach();
    const run = { timestamp: 900, type: 'Offense', playerIds: ['1'], quarter: 1, gameTime: '9:00', playResult: 'Run', yardsGained: 10, formationName: 'I', startYardLine: 30, down: 1, distance: 10 };
    await act(async () => { fb.state.gameCbs.get(ctx.selectedWeek)!({ data: weekData({ playHistory: [run] }), source: 'plays' }); });
    await act(async () => { ctx.handleEditPlay(0); });
    await act(async () => { ctx.handleSaveEditedPlay(new Set(['1']), [], 'I', { playResult: 'Penalty (Accepted)', yardsGained: 10, penaltyOn: 'offense' }); });
    const saved = fb.state.savedPlays[fb.state.savedPlays.length - 1];
    expect(saved.penaltySigned).toBe(true);
  });
});
