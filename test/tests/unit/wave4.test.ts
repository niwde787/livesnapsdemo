import { describe, it, expect } from 'vitest';
import { calculateDrives, generatePlayDescription, isHalftimeBreak } from '../../utils';
import { PlayResult, PlayType } from '../../types';

const play = (o: any) => ({ type: PlayType.Offense, playResult: PlayResult.Run, yardsGained: 2, quarter: 1, gameTime: '10:00', timestamp: 1, highlights: {}, ...o });

describe('W4-01: halftime ends a drive even with no Q3 plays', () => {
  it('splits a Q2 → Q4 run of plays and keeps each drive\'s time sane', () => {
    const drives: any[] = calculateDrives([
      play({ quarter: 2, gameTime: '08:48', playResult: PlayResult.KneelDown, type: PlayType.Defense, timestamp: 1 }),
      play({ quarter: 2, gameTime: '08:13', playResult: PlayResult.KneelDown, type: PlayType.Defense, timestamp: 2 }),
      play({ quarter: 4, gameTime: '00:00', playResult: PlayResult.KneelDown, type: PlayType.Defense, timestamp: 3 }),
    ] as any);
    expect(drives.length).toBe(2);
    expect(drives[0].plays.length).toBe(2);
    expect(drives[0].summary.timeOfPossession).toBe('00:35');
    expect(drives[1].summary.timeOfPossession).toBe('00:00');
  });
  it('still keeps a drive together across Q1 → Q2', () => {
    const drives: any[] = calculateDrives([
      play({ quarter: 1, gameTime: '00:20', timestamp: 1 }),
      play({ quarter: 2, gameTime: '09:50', timestamp: 2 }),
    ] as any);
    expect(drives.length).toBe(1);
  });
});

describe('W4-02: play descriptions', () => {
  const map = new Map<string, any>([
    ['a', { id: 'a', name: 'Adams, Sam', jerseyNumber: 12, position: '' }],
    ['b', { id: 'b', name: 'Lewis, Max', jerseyNumber: 7, position: '' }],
    ['c', { id: 'c', name: 'Hill, Joe', jerseyNumber: undefined, position: 'WR' }],
    ['d', { id: 'd', name: 'Ray, Tom', jerseyNumber: undefined, position: '' }],
  ]);
  it('never starts a name with a comma when the position is blank', () => {
    for (let ts = 1; ts <= 40; ts++) {
      const text = generatePlayDescription(play({ playResult: PlayResult.PassCompleted, timestamp: ts, highlights: { passerId: 'a', receiverId: 'b' } }) as any, map as any);
      expect(text).not.toMatch(/(^|to ), /);
      expect(text).toContain('number 12, Adams');
    }
  });
  it('falls back to position, then name, when there is no number', () => {
    expect(generatePlayDescription(play({ timestamp: 3, highlights: { runnerId: 'c' } }) as any, map as any)).toMatch(/^WR, Hill run/);
    expect(generatePlayDescription(play({ timestamp: 3, highlights: { runnerId: 'd' } }) as any, map as any)).toMatch(/^Ray run/);
  });
  it('gives the same text for the same play every time', () => {
    const m2 = new Map<string, any>([['e', { id: 'e', name: 'Cole, Ben', jerseyNumber: 4, position: 'QB' }]]);
    const p = play({ timestamp: 1712345678901, highlights: { runnerId: 'e' } });
    const first = generatePlayDescription(p as any, m2 as any);
    for (let i = 0; i < 20; i++) expect(generatePlayDescription(p as any, m2 as any)).toBe(first);
  });
});

describe('W4-R-06: halftime rule edge cases', () => {
  it('splits Q2 → Q3 and Q1 → Q3, but not Q3 → Q4, Q4 → OT, or unknown quarters', () => {
    expect(isHalftimeBreak(2, 3)).toBe(true);
    expect(isHalftimeBreak(1, 3)).toBe(true);
    expect(isHalftimeBreak(2, 4)).toBe(true);
    expect(isHalftimeBreak(3, 4)).toBe(false);
    expect(isHalftimeBreak(4, 5)).toBe(false);
    expect(isHalftimeBreak(1, 2)).toBe(false);
    expect(isHalftimeBreak(undefined, 3)).toBe(false);
    expect(isHalftimeBreak(0, 4)).toBe(false);
  });
  it('keeps a PAT logged after halftime with the drive that scored', () => {
    const drives: any[] = calculateDrives([
      play({ quarter: 2, gameTime: '00:10', playResult: PlayResult.RunTouchdown, yardsGained: 5, timestamp: 1 }),
      play({ quarter: 3, gameTime: '10:00', playResult: PlayResult.PAT_2pt_KickGood, type: PlayType.SpecialTeams, yardsGained: 0, timestamp: 2 }),
    ] as any);
    expect(drives.length).toBe(1);
  });
  it('leaves games with only second-half plays as one drive', () => {
    const drives: any[] = calculateDrives([
      play({ quarter: 3, gameTime: '05:00', timestamp: 1 }),
      play({ quarter: 4, gameTime: '09:30', timestamp: 2 }),
    ] as any);
    expect(drives.length).toBe(1);
    expect(drives[0].summary.timeOfPossession).toBe('05:30');
  });
});

describe('W4-R-07: description styles and odd inputs', () => {
  const m = new Map<string, any>([
    ['e', { id: 'e', name: 'Cole, Ben', jerseyNumber: 4, position: 'QB' }],
    ['z', { id: 'z', name: 'Zero, Al', jerseyNumber: 0, position: '' }],
    ['n', { id: 'n', name: 'Nan, Ed', jerseyNumber: NaN, position: '' }],
    ['x', { id: 'x', name: '', jerseyNumber: 7, position: '' }],
  ]);
  const run = (ts: any, id?: string) => generatePlayDescription(play({ timestamp: ts, highlights: { runnerId: id } }) as any, m as any);
  it('uses both "number X, Name" and "Position, Name" across plays', () => {
    const texts = Array.from({ length: 30 }, (_, i) => run(1000 + i, 'e'));
    expect(texts.some(t => t.startsWith('number 4, Cole'))).toBe(true);
    expect(texts.some(t => t.startsWith('QB, Cole'))).toBe(true);
  });
  it('handles jersey 0, NaN numbers, blank names, odd timestamps and missing ids', () => {
    expect(run(5, 'z')).toMatch(/^number 0, Zero run/);
    expect(run(5, 'n')).toMatch(/^Nan run/);
    expect(run(5, 'x')).toMatch(/^number 7 run/);
    expect(run(NaN, 'e')).toMatch(/Cole run/);
    expect(run('abc', 'e')).toMatch(/Cole run/);
    expect(run(5, undefined)).toMatch(/^Player run/);
  });
});
