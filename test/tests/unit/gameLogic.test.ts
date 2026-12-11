import { describe, it, expect } from 'vitest';
import { nextWeekId, shouldConvertToTurnoverOnDowns, saveSignature } from '../../logic/gameLogic';
import { PlayResult, PlayType } from '../../types';

describe('nextWeekId (LOG-03)', () => {
  it('starts at WK1', () => expect(nextWeekId([])).toBe('WK1'));
  it('uses the highest number, not the count', () => {
    // WK2 was deleted: the old code produced WK3 again and overwrote the real WK3.
    expect(nextWeekId(['WK1', 'WK3'])).toBe('WK4');
  });
  it('ignores non-WK ids (demo weeks) and never returns a used id', () => {
    expect(nextWeekId(['8U-WK1', 'WK2', 'WK3'])).toBe('WK4');
    expect(nextWeekId(new Set(['WK1', 'WK2']))).toBe('WK3');
  });
});

describe('shouldConvertToTurnoverOnDowns (LOG-08)', () => {
  const play = (playResult: string, extra: Partial<{ type: string; down: number }> = {}) =>
    ({ type: PlayType.Offense, down: 4, playResult, ...extra });

  it('converts an ordinary short 4th-down run or pass', () => {
    expect(shouldConvertToTurnoverOnDowns(play(PlayResult.Run), false)).toBe(true);
    expect(shouldConvertToTurnoverOnDowns(play(PlayResult.PassIncomplete), false)).toBe(true);
    expect(shouldConvertToTurnoverOnDowns(play(PlayResult.SackTaken), false)).toBe(true);
  });
  it('never converts penalties or manual adjustments', () => {
    for (const r of [PlayResult.PenaltyAccepted, PlayResult.PenaltyDeclined, PlayResult.PenaltyOffsetting, PlayResult.ManualAdjustment]) {
      expect(shouldConvertToTurnoverOnDowns(play(r), false)).toBe(false);
    }
  });
  it('never converts scores, turnovers and kicks (same as before)', () => {
    for (const r of [PlayResult.RunTouchdown, PlayResult.PassTouchdown, PlayResult.InterceptionThrown, PlayResult.FumbleLost,
      PlayResult.Punt, PlayResult.FieldGoalGood, PlayResult.FieldGoalFailed, PlayResult.FieldGoalBlocked, PlayResult.PuntBlocked,
      PlayResult.OffensiveSafety, PlayResult.FumbleTouchback, PlayResult.OffensiveFumbleRecoveryTD]) {
      expect(shouldConvertToTurnoverOnDowns(play(r), false)).toBe(false);
    }
  });
  it('does nothing when a first down was gained, on other downs, or on defense', () => {
    expect(shouldConvertToTurnoverOnDowns(play(PlayResult.Run), true)).toBe(false);
    expect(shouldConvertToTurnoverOnDowns(play(PlayResult.Run, { down: 3 }), false)).toBe(false);
    expect(shouldConvertToTurnoverOnDowns(play(PlayResult.DefenseTackle, { type: PlayType.Defense }), false)).toBe(false);
  });
});

describe('saveSignature (LOG-04)', () => {
  const base = { ourScore: 7, possession: 'home', gameTime: 400 };
  it('a clock tick is not a change while the clock runs', () => {
    expect(saveSignature({ ...base, gameTime: 399 }, true)).toBe(saveSignature(base, true));
  });
  it('a real change is still a change while the clock runs', () => {
    expect(saveSignature({ ...base, possession: 'away' }, true)).not.toBe(saveSignature(base, true));
  });
  it('a manual time edit with the clock stopped is a change', () => {
    expect(saveSignature({ ...base, gameTime: 300 }, false)).not.toBe(saveSignature(base, false));
  });
});

import { insertionSlot } from '../../logic/gameLogic';

describe('W2-R-05: inserted plays sort between their neighbours', () => {
  const sortPlays = (a: any, b: any) => {
    if (a.quarter !== b.quarter) return a.quarter - b.quarter;
    const t = (g: string) => { const [m, s] = g.split(':').map(Number); return m * 60 + s; };
    if (t(a.gameTime) !== t(b.gameTime)) return t(b.gameTime) - t(a.gameTime);
    return a.timestamp - b.timestamp;
  };
  const place = (history: any[], index: number) => {
    const slot = insertionSlot(history, index)!;
    const item = { id: 'NEW', ...slot };
    return [...history, item].sort(sortPlays).map(p => p.id);
  };
  const same = [
    { id: 'A', quarter: 1, gameTime: '9:00', timestamp: 1000 },
    { id: 'B', quarter: 1, gameTime: '9:00', timestamp: 5000 },
    { id: 'C', quarter: 1, gameTime: '9:00', timestamp: 9000 },
  ];
  it('before #2 when all share a game time', () => expect(place(same, 1)).toEqual(['A', 'NEW', 'B', 'C']));
  it('before #1', () => expect(place(same, 0)).toEqual(['NEW', 'A', 'B', 'C']));
  it('before #3 with different times', () => {
    const h = [
      { id: 'A', quarter: 1, gameTime: '9:00', timestamp: 1000 },
      { id: 'B', quarter: 1, gameTime: '8:30', timestamp: 2000 },
      { id: 'C', quarter: 2, gameTime: '10:00', timestamp: 3000 },
    ];
    expect(place(h, 2)).toEqual(['A', 'B', 'NEW', 'C']);
  });
  it('returns null when there is no room between two plays', () => {
    expect(insertionSlot([{ quarter: 1, gameTime: '9:00', timestamp: 10 }, { quarter: 1, gameTime: '9:00', timestamp: 11 }], 1)).toBeNull();
  });
});
