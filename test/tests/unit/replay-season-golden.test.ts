// Golden games from the 2022 NFL season (nflverse play-by-play), replayed snap by snap through the app's own logic.
// Between them they cover a safety, pick-sixes and a fumble-return TD, blocked kicks, onside kicks, kickoff touchbacks we
// receive, opponent field goals, a muffed punt and penalties on plays that count (Wave 5 translator, tests/sim/replay.ts).
// Data: tests/sim/fixtures/<game id>.json, only the columns the replay reads.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { PlayResult as R } from '../../types';
import { replayGame, realFacts } from '../sim/replay';

const load = (id: string) => JSON.parse(readFileSync(`tests/sim/fixtures/${id}.json`, 'utf8')) as { us: string; plays: any[] };

interface Golden {
  id: string; checked: number;
  /** [row index, field, expected (real), got (app)] */
  exceptions: [number, string, string, string][];
  score: { us: number; opponent: number };
  firstDowns: [number, number]; third: [[number, number], [number, number]]; fourth: [[number, number], [number, number]]; turnovers: [number, number];
  results: R[];
}

const GAMES: Golden[] = [
  { // HOU 14, CLE 27: a defensive safety, a pick-six and a fumble-return TD against us, an onside kick, a kickoff touchback we receive
    id: '2022_13_CLE_HOU', checked: 147, exceptions: [], score: { us: 14, opponent: 27 },
    firstDowns: [16, 14], third: [[1, 12], [4, 13]], fourth: [[1, 2], [0, 0]], turnovers: [4, 2],
    results: [R.DefensiveSafety, R.InterceptionReturnTD_Opponent, R.FumbleReturnTD_Opponent, R.OnsideKickLost, R.KickoffTouchbackReceived, R.OpponentFieldGoalGood, R.MuffedPuntLost],
  },
  { // NO 14, CAR 22: a fumble-return TD against us, a blocked field goal, an onside kick
    id: '2022_03_NO_CAR', checked: 149, exceptions: [[101, 'spot', '62', '70']], score: { us: 14, opponent: 22 },
    firstDowns: [19, 12], third: [[5, 13], [4, 14]], fourth: [[0, 0], [0, 1]], turnovers: [3, 0],
    results: [R.FieldGoalBlocked, R.FumbleReturnTD_Opponent, R.OnsideKickLost, R.OpponentFieldGoalGood],
  },
  { // ATL 27, LA 31: we block a punt and return it for a TD, a safety, a kickoff touchback we receive
    id: '2022_02_ATL_LA', checked: 130, exceptions: [[16, 'spot', '66', '74']], score: { us: 27, opponent: 31 },
    firstDowns: [17, 24], third: [[3, 10], [6, 10]], fourth: [[1, 2], [0, 1]], turnovers: [3, 3],
    results: [R.BlockedPuntReturnTD, R.DefensiveSafety, R.KickoffTouchbackReceived],
  },
  { // MIN 34, ARI 26: a blocked field goal, a muffed punt we recover
    id: '2022_08_ARI_MIN', checked: 163, exceptions: [], score: { us: 34, opponent: 26 },
    firstDowns: [24, 25], third: [[6, 13], [4, 11]], fourth: [[0, 1], [0, 1]], turnovers: [1, 3],
    results: [R.FieldGoalBlocked, R.PuntMuffRecovered],
  },
];

describe.each(GAMES)('SIM golden game $id', (g) => {
  const data = load(g.id);
  const r = replayGame(data.plays, data.us);
  const real = realFacts(data.plays, data.us);
  const kc = r.stats.ourStats, opp = r.stats.opponentStats;

  it('predicts down, distance, spot and possession on every snap but the known exceptions', () => {
    expect(r.checked).toBe(g.checked);
    expect(r.mismatches.map(m => [m.index, m.field, m.expected, m.got])).toEqual(g.exceptions);
  });
  it('the exceptions are the missed-field-goal spot (league rule: the app uses the line of scrimmage)', () => {
    r.mismatches.forEach(m => expect(['Field Goal Failed', 'Opponent Field Goal Missed']).toContain(m.prevResult));
  });
  it('score at the end of Q4 matches the real one', () => {
    expect(r.score).toEqual(g.score);
    expect(real.score).toEqual(g.score);
  });
  it('first, third and fourth downs and turnovers match the real game', () => {
    expect([kc.firstDowns, opp.firstDowns]).toEqual(g.firstDowns);
    expect([[kc.thirdDownConversions, kc.thirdDownAttempts], [opp.thirdDownConversions, opp.thirdDownAttempts]]).toEqual(g.third);
    expect([[kc.fourthDownConversions, kc.fourthDownAttempts], [opp.fourthDownConversions, opp.fourthDownAttempts]]).toEqual(g.fourth);
    expect([kc.turnovers, opp.turnovers]).toEqual(g.turnovers);
    expect([real.ours.firstDowns, real.theirs.firstDowns]).toEqual(g.firstDowns);
    expect([[real.ours.thirdConv, real.ours.thirdAtt], [real.theirs.thirdConv, real.theirs.thirdAtt]]).toEqual(g.third);
    expect([[real.ours.fourthConv, real.ours.fourthAtt], [real.theirs.fourthConv, real.theirs.fourthAtt]]).toEqual(g.fourth);
    expect([real.ours.turnovers, real.theirs.turnovers]).toEqual(g.turnovers);
  });
  it('uses the results this game was chosen for', () => {
    const used = new Set(r.plays.map(p => p.playResult));
    g.results.forEach(res => expect(used.has(res)).toBe(true));
  });
  it('has penalties on plays that count (livePenalty) and stays exact', () => {
    expect(r.plays.some(p => p.livePenalty)).toBe(true);
  });
});
