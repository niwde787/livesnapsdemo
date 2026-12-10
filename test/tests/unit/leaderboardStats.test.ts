import { describe, it, expect } from 'vitest';
import { processPlayerData, processTeamData } from '../../logic/leaderboardStats';
import { PlayResult } from '../../types';

const team = (o: any) => ({ userId: 'u1', teamName: 'Eagles', ageGroup: '10U', ...o });
const qb = { id: '1', name: 'QB', position: 'QB' };
const wr = { id: '2', name: 'WR', position: 'WR' };

describe('LOG-22: leaderboard', () => {
  it('players missing from one week still get stats (profile roster + all weeks)', () => {
    const data = [team({
      roster: [qb, wr],
      weeks: [
        { weekId: 'WK10', players: [qb], playHistory: [] },
        { weekId: 'WK9', players: [qb], playHistory: [{ type: 'Offense', playerIds: ['1', '2'], playResult: PlayResult.PassCompleted, yardsGained: 20, highlights: { passerId: '1', receiverId: '2' } }] },
      ],
    })];
    const stats = processPlayerData(data);
    expect(stats.find(s => s.playerId === '2')?.receivingYards).toBe(20);
  });

  it('interception return yards are not passing or receiving yards', () => {
    const data = [team({ roster: [qb, wr], weeks: [{ playHistory: [
      { type: 'Offense', playerIds: ['1', '2'], playResult: PlayResult.InterceptionThrown, yardsGained: 35, highlights: { passerId: '1', receiverId: '2' } },
    ] }] })];
    const s = processPlayerData(data);
    expect(s.find(p => p.playerId === '1')?.passingYards).toBe(0);
    expect(s.find(p => p.playerId === '2')?.receivingYards).toBe(0);
  });

  it('team: our return yards are not yards allowed; safeties are not takeaways', () => {
    const data = [team({ weeks: [{ playHistory: [
      { type: 'Defense', playerIds: [], playResult: PlayResult.DefenseTackle, yardsGained: 6 },
      { type: 'Defense', playerIds: [], playResult: PlayResult.Interception, yardsGained: 40 },
      { type: 'Defense', playerIds: [], playResult: PlayResult.DefensiveSafety, yardsGained: 0 },
      { type: 'SpecialTeams', playerIds: [], playResult: PlayResult.MuffedPuntLost, yardsGained: 0 },
    ] }] })];
    const [t] = processTeamData(data);
    expect(t.defensiveYardsAllowed).toBe(6);
    expect(t.turnoversForced).toBe(1);
    expect(t.turnoversCommitted).toBe(1);
  });

  it('out-of-bounds returns count as return yards', () => {
    const data = [team({ roster: [wr], weeks: [{ playHistory: [
      { type: 'SpecialTeams', playerIds: ['2'], playResult: PlayResult.KickReturnOutOfBounds, yardsGained: 18, highlights: { returnerId: '2' } },
    ] }] })];
    expect(processPlayerData(data)[0].kickReturnYards).toBe(18);
  });
});
