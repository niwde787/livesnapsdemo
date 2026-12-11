import { describe, it, expect } from 'vitest';
import { computeTeamStats } from '../../logic/teamStats';
import { calculateDrives } from '../../utils';
import { Play, PlayResult, PlayType } from '../../types';

let t = 0;
const P = (o: Partial<Play>): Play => ({ type: PlayType.Offense, formationName: 'I', playerIds: new Set(), yardsGained: 0, timestamp: ++t, quarter: 1, gameTime: '10:00', ...o } as Play);
const D = (o: Partial<Play>): Play => P({ type: PlayType.Defense, ...o });
const stats = (plays: Play[]) => computeTeamStats(plays, calculateDrives(plays, { skipManual: true }));

describe('LOG-14: team stats', () => {
  it('turnovers are credited to the team that lost the ball', () => {
    const plays = [
      P({ down: 1, startYardLine: 30, yardsGained: 0, playResult: PlayResult.InterceptionThrown }),
      D({ down: 1, startYardLine: 40, yardsGained: 0, playResult: PlayResult.FumbleRecovery }),
      P({ down: 1, startYardLine: 40, yardsGained: 3, playResult: PlayResult.Run }),
      D({ down: 1, startYardLine: 60, yardsGained: 0, playResult: PlayResult.Interception }),
    ];
    const { ourStats, opponentStats } = stats(plays);
    expect(ourStats.turnovers).toBe(1);
    expect(opponentStats.turnovers).toBe(2);
  });

  it('first downs come from the down sequence, not from every 1st-down snap', () => {
    const plays = [
      P({ down: 1, startYardLine: 25, yardsGained: 4, playResult: PlayResult.Run }),   // 2nd & 6
      P({ down: 2, startYardLine: 29, yardsGained: 8, playResult: PlayResult.Run }),   // first down
      P({ down: 1, startYardLine: 37, yardsGained: 2, playResult: PlayResult.Run }),
    ];
    expect(stats(plays).ourStats.firstDowns).toBe(1);
  });

  it('3rd & 15 with a 12-yard gain is not a conversion; 3rd & 1 TD is', () => {
    const notConverted = [P({ down: 1, startYardLine: 30, yardsGained: -5, playResult: PlayResult.Run }), P({ down: 2, startYardLine: 25, yardsGained: 0, playResult: PlayResult.PassIncomplete }), P({ down: 3, startYardLine: 25, yardsGained: 12, playResult: PlayResult.PassCompleted })];
    expect(stats(notConverted).ourStats).toMatchObject({ thirdDownAttempts: 1, thirdDownConversions: 0 });
    const td = [P({ down: 1, startYardLine: 90, yardsGained: 5, playResult: PlayResult.Run }), P({ down: 2, startYardLine: 95, yardsGained: 4, playResult: PlayResult.Run }), P({ down: 3, startYardLine: 99, yardsGained: 1, distance: 'Goal', playResult: PlayResult.RunTouchdown })];
    expect(stats(td).ourStats).toMatchObject({ thirdDownAttempts: 1, thirdDownConversions: 1 });
  });

  it('penalty yardage is not offense yardage; penalties go to the team that committed them', () => {
    const plays = [
      P({ down: 1, startYardLine: 30, yardsGained: 10, playResult: PlayResult.PenaltyAccepted, penaltySigned: true, penaltyOn: 'offense' }),
      P({ down: 1, startYardLine: 20, yardsGained: 6, playResult: PlayResult.Run }),
      D({ down: 1, startYardLine: 60, yardsGained: 5, playResult: PlayResult.PenaltyAccepted, penaltySigned: true, penaltyOn: 'offense' }),
    ];
    const { ourStats, opponentStats } = stats(plays);
    expect(ourStats.totalYards).toBe(6);
    expect(ourStats.penalties).toBe(1);
    expect(opponentStats.penalties).toBe(1);
  });

  it('2-point conversion tries count as PAT attempts', () => {
    const plays = [P({ down: 1, startYardLine: 97, playResult: PlayResult.TwoPointConversion_Run_Good }), P({ down: 1, startYardLine: 97, playResult: PlayResult.TwoPointConversion_Pass_Failed })];
    expect(stats(plays).ourStats).toMatchObject({ patAttempts: 2, patConversions: 1 });
  });
});

describe('W2-R-06: first downs only on scrimmage snaps', () => {
  it('kick returns, punt returns and fair catches are not first downs', () => {
    const plays = [P({ type: PlayType.SpecialTeams, startYardLine: 0, yardsGained: 25, playResult: PlayResult.KickReturn }),
      P({ down: 1, startYardLine: 25, yardsGained: 3, playResult: PlayResult.Run })];
    expect(stats(plays).ourStats.firstDowns).toBe(0);
  });
  it('every scrimmage TD is a first down, goal to go included (SIM-01, official stats convention)', () => {
    const long = [P({ down: 1, startYardLine: 40, yardsGained: 60, playResult: PlayResult.RunTouchdown })];
    expect(stats(long).ourStats.firstDowns).toBe(1);
    const goal = [P({ down: 1, startYardLine: 92, yardsGained: 4, playResult: PlayResult.Run }), P({ down: 2, startYardLine: 96, yardsGained: 4, playResult: PlayResult.RunTouchdown })];
    expect(stats(goal).ourStats.firstDowns).toBe(1); // the TD, not the 4-yard run
  });
  it('opponent touchdowns are treated the same whatever the result name', () => {
    for (const r of [PlayResult.OpponentScored, PlayResult.OpponentTouchdownRun]) {
      const plays = [D({ down: 1, startYardLine: 70, yardsGained: 70, playResult: r })];
      expect(stats(plays).opponentStats.firstDowns).toBe(1);
    }
  });
});

describe('R2-02: return touchdowns count for the team that scored', () => {
  it('a pick-six on our 3rd down is not our first down or conversion', () => {
    const plays = [P({ down: 1, startYardLine: 30, yardsGained: 2 }), P({ down: 2, startYardLine: 32, yardsGained: 1 }),
      P({ down: 3, startYardLine: 33, yardsGained: 33, playResult: PlayResult.InterceptionReturnTD_Opponent })];
    const { ourStats } = stats(plays);
    expect(ourStats.firstDowns).toBe(0);
    expect(ourStats).toMatchObject({ thirdDownAttempts: 1, thirdDownConversions: 0 });
  });
  it('our scoop-and-score on their 3rd down is not their first down', () => {
    const plays = [D({ down: 3, startYardLine: 60, yardsGained: 40, playResult: PlayResult.FumbleReturnTD })];
    expect(stats(plays).opponentStats).toMatchObject({ firstDowns: 0, thirdDownConversions: 0 });
  });
});
