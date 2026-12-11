import { describe, it, expect } from 'vitest';
import {
  activeLivePenalty, canHaveLivePenalty, computeNextPlayState, endSpot, enforcePenalty, formatDistance, formatDownAndDistance,
  formatSpot, livePenaltyYards, offenseYards,
} from '../../logic/fieldPosition';
import { computeTeamStats, earnedFirstDown } from '../../logic/teamStats';
import { draftFromLivePenalty, draftToLivePenalty, emptyLivePenaltyDraft, livePenaltyError, livePenaltyPreview } from '../../logic/livePenalty';
import { calculateDrives, calculateScoreAdjustments, generatePlayDescription, getPlayResultOptionsForType } from '../../utils';
import { getFootballRule } from '../../rules';
import { resolveAutoTouchdown } from '../../logic/gameLogic';
import { Play, PlayResult, PlayType } from '../../types';

const P = (o: Partial<Play>): Play => ({ type: PlayType.Offense, formationName: 'I', playerIds: new Set(), yardsGained: 0, timestamp: 0, ...o } as Play);
const D = (o: Partial<Play>): Play => P({ type: PlayType.Defense, ...o });
const S = (o: Partial<Play>): Play => P({ type: PlayType.SpecialTeams, ...o });
const next = (plays: Play[], ours = true) => computeNextPlayState(plays[plays.length - 1], plays, ours);
const after = (last: Play) => computeNextPlayState(last, undefined, true);
const pen = (o: Partial<Play>) => P({ playResult: PlayResult.PenaltyAccepted, penaltySigned: true, ...o });
const allOptions = (t: PlayType) => getPlayResultOptionsForType(t).flatMap(g => g.options);

describe('W5-01: half the distance to the goal', () => {
  it('enforcePenalty halves toward either goal line and keeps fractions', () => {
    expect(enforcePenalty(6, 10, true)).toBe(3);
    expect(enforcePenalty(5, 10, true)).toBe(2.5);
    expect(enforcePenalty(96, 15, false)).toBe(98);
    expect(enforcePenalty(95, 15, false)).toBe(97.5);
    expect(enforcePenalty(50, 15, true)).toBe(35);
    expect(enforcePenalty(50, 15, false)).toBe(65);
  });

  it('holding (10) on us at our 6 -> our 3, 1st & 13', () => {
    const play = pen({ down: 1, startYardLine: 6, yardsGained: 10, penaltyOn: 'offense' });
    expect(endSpot(play)).toBe(3);
    expect(next([play])).toMatchObject({ down: 1, startYardLine: 3, distance: 13 });
  });

  it('15-yard defensive penalty at their 4 -> their 2, 1st & Goal (auto first down)', () => {
    const play = pen({ down: 2, startYardLine: 96, yardsGained: 15, penaltyOn: 'defense', isAutoFirstDown: true });
    expect(endSpot(play)).toBe(98);
    expect(next([play])).toMatchObject({ down: 1, startYardLine: 98, distance: 'Goal' });
  });

  it('5 yards on the opponent offense at their own 4 (spot 96, toward 100) -> spot 98', () => {
    const play = D({ down: 1, startYardLine: 96, yardsGained: 5, playResult: PlayResult.PenaltyAccepted, penaltySigned: true, penaltyOn: 'offense' });
    expect(endSpot(play)).toBe(98);
    // a penalty on the opponent defense (= our offense is not involved) moves toward our goal
    const onUs = D({ down: 1, startYardLine: 4, yardsGained: 10, playResult: PlayResult.PenaltyAccepted, penaltySigned: true, penaltyOn: 'defense' });
    expect(endSpot(onUs)).toBe(2); // our defense held at our 4: half the distance to OUR goal
  });

  it('a penalty far from the goal is unchanged', () => {
    expect(endSpot(pen({ startYardLine: 50, yardsGained: 15, penaltyOn: 'offense' }))).toBe(35);
    expect(endSpot(pen({ startYardLine: 50, yardsGained: 5, penaltyOn: 'defense' }))).toBe(55);
  });

  it('legacy penalties (no penaltySigned) keep their stored sign and are not halved', () => {
    const legacy = P({ down: 1, startYardLine: 6, yardsGained: -10, playResult: PlayResult.PenaltyAccepted, penaltyOn: 'offense' });
    expect(endSpot(legacy)).toBe(0);
    expect(offenseYards(legacy, 6)).toBe(-10);
  });

  it('offenseYards returns the enforced distance when the start is known (drive yards match the spot change)', () => {
    const play = pen({ down: 1, startYardLine: 6, yardsGained: 10, penaltyOn: 'offense' });
    expect(offenseYards(play)).toBe(-10);
    expect(offenseYards(play, 6)).toBe(-3);
    const drive = calculateDrives([play]);
    expect(drive[0].summary.yards).toBe(-3);
    expect(drive[0].summary.endYardLine).toBe(3);
  });

  it('display: whole yards, "inches" under a yard, at least 1 when not Goal', () => {
    expect(formatDistance('Goal')).toBe('Goal');
    expect(formatDistance(0.5)).toBe('inches');
    expect(formatDistance(1.4)).toBe('1');
    expect(formatDistance(2.5)).toBe('3');
    expect(formatDistance(10)).toBe('10');
    expect(formatDownAndDistance(1, 0.5)).toBe('1st & inches');
    expect(formatDownAndDistance(3, 'Goal')).toBe('3rd & Goal');
    expect(formatSpot(2.5)).toBe('own 3');
    expect(formatSpot(97.5)).toBe('opp 3');
    expect(formatSpot(50)).toBe('50');
  });

  it('fractional spots flow through the next state without rounding', () => {
    // holding at our 5: spot 2.5, line to gain 15, 12.5 to go
    const s = next([pen({ down: 1, startYardLine: 5, yardsGained: 10, penaltyOn: 'offense' })]);
    expect(s.startYardLine).toBe(2.5);
    expect(s.distance).toBe(12.5);
  });
});

describe('W5-02: safety -> free kick', () => {
  it('offensive safety: the opponent scores 2 and WE free-kick from our 20', () => {
    const rule = getFootballRule(PlayResult.OffensiveSafety);
    expect(rule).toMatchObject({ nextSituation: 'kickoff', nextTab: PlayType.SpecialTeams, score: { us: 0, opponent: 2 } });
    expect(after(P({ playResult: PlayResult.OffensiveSafety, startYardLine: 5, yardsGained: -5 })))
      .toMatchObject({ down: 1, startYardLine: 20, isOurDrive: true });
  });
  it('a normal kickoff still starts at 40', () => {
    expect(after(P({ playResult: PlayResult.FieldGoalGood, type: PlayType.SpecialTeams, startYardLine: 80 })))
      .toMatchObject({ startYardLine: 40, isOurDrive: true });
  });
  it('defensive safety: we score 2 and they free-kick to us', () => {
    const rule = getFootballRule(PlayResult.DefensiveSafety);
    expect(rule).toMatchObject({ nextSituation: 'receive_kickoff', nextTab: PlayType.SpecialTeams, score: { us: 2, opponent: 0 } });
    expect(after(D({ playResult: PlayResult.DefensiveSafety, startYardLine: 3 }))).toMatchObject({ startYardLine: 0, isOurDrive: false });
  });
  it('the score is unchanged from before', () => {
    expect(calculateScoreAdjustments(PlayResult.OffensiveSafety)).toEqual({ ourScoreAdjustment: 0, opponentScoreAdjustment: 2 });
    expect(calculateScoreAdjustments(PlayResult.DefensiveSafety)).toEqual({ ourScoreAdjustment: 2, opponentScoreAdjustment: 0 });
  });
});

describe('W5-03: a penalty on a play that counts', () => {
  const live = (lp: NonNullable<Play['livePenalty']>, o: Partial<Play> = {}) =>
    P({ down: 1, startYardLine: 30, yardsGained: 12, playResult: PlayResult.Run, livePenalty: lp, ...o });

  it('previous_spot wipes out the play yards; end_of_play enforces from where it ended', () => {
    expect(endSpot(live({ team: 'us', yards: 10, enforcedFrom: 'previous_spot' }))).toBe(20);
    expect(endSpot(live({ team: 'us', yards: 10, enforcedFrom: 'end_of_play' }))).toBe(32);
    expect(endSpot(live({ team: 'opponent', yards: 15, enforcedFrom: 'end_of_play' }))).toBe(57);
    expect(endSpot(live({ team: 'opponent', yards: 5, enforcedFrom: 'previous_spot' }))).toBe(35);
  });

  it('half the distance applies to live penalties too', () => {
    expect(endSpot(live({ team: 'opponent', yards: 15, enforcedFrom: 'end_of_play' }, { startYardLine: 80 }))).toBe(96); // 92, then half of the 8 yards left
    expect(endSpot(live({ team: 'us', yards: 15, enforcedFrom: 'previous_spot' }, { startYardLine: 8 }))).toBe(4);
  });

  it('a defensive team uses the same teams-not-sides rule on a Defense play', () => {
    // opponent snap from 60 gains 5 (spot 55); OUR foul (us) moves toward our goal: 55 - 10
    const play = D({ down: 1, startYardLine: 60, yardsGained: 5, playResult: PlayResult.DefenseTackle, livePenalty: { team: 'us', yards: 10, enforcedFrom: 'end_of_play' } });
    expect(endSpot(play)).toBe(45);
    // THEIR foul from the previous spot moves toward 100
    const play2 = D({ down: 1, startYardLine: 60, yardsGained: 5, playResult: PlayResult.DefenseTackle, livePenalty: { team: 'opponent', yards: 5, enforcedFrom: 'previous_spot' } });
    expect(endSpot(play2)).toBe(65);
  });

  it('the down is replayed (+1 with loss of down) unless the line to gain is reached or the foul gives a first down', () => {
    expect(next([live({ team: 'us', yards: 10, enforcedFrom: 'previous_spot' }, { down: 2 })]))
      .toMatchObject({ down: 2, startYardLine: 20 });
    expect(next([live({ team: 'us', yards: 5, enforcedFrom: 'end_of_play', lossOfDown: true }, { down: 2, yardsGained: 2 })]))
      .toMatchObject({ down: 3, startYardLine: 27 });
    // 12 yards from 30 reaches the line to gain (40); a 5-yard foul on them end_of_play still does
    expect(next([live({ team: 'opponent', yards: 5, enforcedFrom: 'end_of_play' })]))
      .toMatchObject({ down: 1, startYardLine: 47, distance: 10 });
    // short of the line, but the foul gives a first down
    expect(next([live({ team: 'opponent', yards: 5, enforcedFrom: 'end_of_play', autoFirstDown: true }, { yardsGained: 2 })]))
      .toMatchObject({ down: 1, startYardLine: 37, distance: 10 });
    // short of the line and a foul that replays the down: 1st & ... keeps the series
    expect(next([live({ team: 'opponent', yards: 5, enforcedFrom: 'end_of_play' }, { yardsGained: 2 })]))
      .toMatchObject({ down: 1, startYardLine: 37, distance: 3 });
  });

  it('the line to gain survives a replayed 1st down', () => {
    const plays = [
      live({ team: 'opponent', yards: 5, enforcedFrom: 'end_of_play' }, { yardsGained: 2 }),   // 1st & 10 at 30 -> 1st & 3 at 37
      P({ down: 1, startYardLine: 37, yardsGained: 4, playResult: PlayResult.Run }),            // reaches 41 >= 40
    ];
    expect(next(plays)).toMatchObject({ down: 1, startYardLine: 41, distance: 10 });
  });

  it('a live penalty on 4th down replays it; with loss of down the other team takes over at the spot', () => {
    const base = { down: 4, startYardLine: 50, yardsGained: -1 } as Partial<Play>;
    const plays4 = (lp: NonNullable<Play['livePenalty']>) => [
      P({ down: 1, startYardLine: 45, yardsGained: 0 }), P({ down: 2, startYardLine: 45, yardsGained: 2 }), P({ down: 3, startYardLine: 47, yardsGained: 3 }),
      live(lp, base),
    ];
    expect(next(plays4({ team: 'opponent', yards: 5, enforcedFrom: 'end_of_play' }))).toMatchObject({ down: 4, startYardLine: 54, distance: 1, isOurDrive: true });
    expect(next(plays4({ team: 'us', yards: 5, enforcedFrom: 'end_of_play', lossOfDown: true }))).toMatchObject({ down: 1, startYardLine: 44, isOurDrive: false });
  });

  it('plays that change possession: the penalty moves the new team\'s starting spot (end_of_play semantics)', () => {
    // our punt from 40 for 35 -> they start at 75
    const punt = (lp: NonNullable<Play['livePenalty']>) => S({ playResult: PlayResult.Punt, startYardLine: 40, yardsGained: 35, livePenalty: lp });
    expect(after(punt({ team: 'us', yards: 15, enforcedFrom: 'previous_spot' }))).toMatchObject({ startYardLine: 60, isOurDrive: false });
    expect(after(punt({ team: 'opponent', yards: 15, enforcedFrom: 'end_of_play' }))).toMatchObject({ startYardLine: 87.5, isOurDrive: false });
    // fixed spots move too: a touchback at their 20 (80) with a foul on them
    expect(after(S({ playResult: PlayResult.PuntTouchback, startYardLine: 40, livePenalty: { team: 'opponent', yards: 5, enforcedFrom: 'end_of_play' } })))
      .toMatchObject({ startYardLine: 85, isOurDrive: false });
    // an interception: they start at the spot, our foul after the play
    expect(after(P({ playResult: PlayResult.InterceptionThrown, startYardLine: 50, yardsGained: 10, livePenalty: { team: 'us', yards: 5, enforcedFrom: 'end_of_play' } })))
      .toMatchObject({ startYardLine: 55, isOurDrive: false });
  });

  it('is not allowed on penalties, tries, or plays that lead to a try or a kickoff', () => {
    const lp = { team: 'us' as const, yards: 5, enforcedFrom: 'end_of_play' as const };
    for (const r of [PlayResult.PenaltyAccepted, PlayResult.PenaltyDeclined, PlayResult.PenaltyOffsetting, PlayResult.PAT_1pt_ConversionGood,
      PlayResult.TwoPointConversion_Run_Good, PlayResult.RunTouchdown, PlayResult.FieldGoalGood, PlayResult.OffensiveSafety, PlayResult.DefensiveSafety,
      PlayResult.OpponentTouchdownRun, PlayResult.OpponentFieldGoalGood, PlayResult.OpponentPAT1ptGood]) {
      expect(canHaveLivePenalty(r)).toBe(false);
      expect(activeLivePenalty({ playResult: r, livePenalty: lp })).toBeUndefined();
    }
    for (const r of [PlayResult.Run, PlayResult.PassIncomplete, PlayResult.Punt, PlayResult.KickoffTackle, PlayResult.InterceptionThrown, PlayResult.TurnoverOnDowns]) {
      expect(canHaveLivePenalty(r)).toBe(true);
    }
    // an ignored penalty leaves the play exactly as without it
    expect(endSpot(P({ playResult: PlayResult.RunTouchdown, startYardLine: 90, yardsGained: 10, livePenalty: lp }))).toBe(100);
  });

  it('old plays without livePenalty behave exactly as before', () => {
    const plain = P({ down: 2, startYardLine: 30, yardsGained: 4, playResult: PlayResult.Run });
    expect(endSpot(plain)).toBe(34);
    expect(next([plain])).toMatchObject({ down: 3, startYardLine: 34, distance: 6 });
    expect(offenseYards(plain, 30)).toBe(4);
  });

  it('a turnover on downs plus a live penalty: accepting the foul replays the 4th down at the enforced spot (m1)', () => {
    const lead = [
      P({ down: 1, startYardLine: 45, yardsGained: 0 }), P({ down: 2, startYardLine: 45, yardsGained: 2 }), P({ down: 3, startYardLine: 47, yardsGained: 3 }),
    ];
    const tod = (lp: NonNullable<Play['livePenalty']>) => P({ down: 4, startYardLine: 50, yardsGained: 3, playResult: PlayResult.TurnoverOnDowns, livePenalty: lp });
    expect(endSpot(tod({ team: 'us', yards: 10, enforcedFrom: 'previous_spot' }))).toBe(40);
    // no loss of down: replay the 4th down (line to gain is still 55)
    expect(next([...lead, tod({ team: 'us', yards: 10, enforcedFrom: 'previous_spot' })]))
      .toMatchObject({ down: 4, startYardLine: 40, distance: 15, isOurDrive: true });
    // loss of down: the other team takes over at the enforced spot
    expect(next([...lead, tod({ team: 'us', yards: 10, enforcedFrom: 'previous_spot', lossOfDown: true })]))
      .toMatchObject({ down: 1, startYardLine: 40, isOurDrive: false });
    // a play with no live penalty is still a plain turnover
    expect(after(P({ down: 4, startYardLine: 50, yardsGained: 3, playResult: PlayResult.TurnoverOnDowns })))
      .toMatchObject({ startYardLine: 53, isOurDrive: false });
    // the drive continues after the replayed 4th down, and the 4th down is not counted as an attempt
    const replayed = [...lead, tod({ team: 'us', yards: 10, enforcedFrom: 'previous_spot' }), P({ down: 4, startYardLine: 40, yardsGained: 15, playResult: PlayResult.Run })];
    expect(calculateDrives(replayed)).toHaveLength(1);
    expect(computeTeamStats(replayed, calculateDrives(replayed)).ourStats.fourthDownAttempts).toBe(1);
  });

  describe('stats', () => {
    const stats = (plays: Play[]) => computeTeamStats(plays, calculateDrives(plays, { skipManual: true }));

    it('counts one penalty with the ENFORCED yards, for the team that committed it', () => {
      const plays = [P({ down: 1, startYardLine: 6, yardsGained: 2, playResult: PlayResult.Run, livePenalty: { team: 'us', yards: 10, enforcedFrom: 'previous_spot' } })];
      const { ourStats, opponentStats } = stats(plays);
      expect(ourStats.penalties).toBe(1);
      expect(ourStats.penaltyYards).toBe(3);
      expect(opponentStats.penalties).toBe(0);
      expect(livePenaltyYards(plays[0])).toBe(3);
      const theirs = stats([P({ down: 1, startYardLine: 40, yardsGained: 8, playResult: PlayResult.Run, livePenalty: { team: 'opponent', yards: 15, enforcedFrom: 'end_of_play' } })]);
      expect(theirs.opponentStats.penalties).toBe(1);
      expect(theirs.opponentStats.penaltyYards).toBe(15);
      expect(theirs.ourStats.rushingYards).toBe(8);
      expect(theirs.ourStats.totalYards).toBe(8);
    });

    it('previous_spot: the play yards do not count toward offense yards; end_of_play: they do', () => {
      const wiped = stats([P({ down: 1, startYardLine: 30, yardsGained: 20, playResult: PlayResult.PassCompleted, livePenalty: { team: 'us', yards: 10, enforcedFrom: 'previous_spot' } })]);
      expect(wiped.ourStats.totalYards).toBe(0);
      expect(wiped.ourStats.passingYards).toBe(0);
      const kept = stats([P({ down: 1, startYardLine: 30, yardsGained: 20, playResult: PlayResult.PassCompleted, livePenalty: { team: 'opponent', yards: 5, enforcedFrom: 'end_of_play' } })]);
      expect(kept.ourStats.totalYards).toBe(20);
      expect(kept.ourStats.passingYards).toBe(20);
    });

    it('a first down by penalty counts, and a replayed down is not another attempt', () => {
      const ppl = [
        P({ down: 1, startYardLine: 30, yardsGained: 0, playResult: PlayResult.PassIncomplete }),
        P({ down: 2, startYardLine: 30, yardsGained: 2, playResult: PlayResult.Run }),
        P({ down: 3, startYardLine: 32, yardsGained: 0, playResult: PlayResult.PassIncomplete, livePenalty: { team: 'opponent', yards: 5, enforcedFrom: 'end_of_play' } }), // replayed 3rd
        P({ down: 3, startYardLine: 37, yardsGained: 0, playResult: PlayResult.PassIncomplete, livePenalty: { team: 'opponent', yards: 5, enforcedFrom: 'end_of_play', autoFirstDown: true } }),
      ];
      const { ourStats } = stats(ppl);
      expect(ourStats.firstDowns).toBe(1);
      expect(ourStats.thirdDownAttempts).toBe(1);
      expect(ourStats.thirdDownConversions).toBe(1);
      expect(earnedFirstDown(ppl, 2, true)).toBe(false);
      expect(earnedFirstDown(ppl, 3, true)).toBe(true);
    });

    it('a live penalty on a replayed 1st down is not a first down unless the line is reached', () => {
      const ppl = [P({ down: 1, startYardLine: 30, yardsGained: 5, playResult: PlayResult.Run, livePenalty: { team: 'us', yards: 5, enforcedFrom: 'end_of_play' } })];
      expect(stats(ppl).ourStats.firstDowns).toBe(0);
    });
  });

  it('description appends a short penalty note', () => {
    const play = P({ playResult: PlayResult.Run, yardsGained: 5, livePenalty: { team: 'opponent', yards: 15, enforcedFrom: 'end_of_play' } });
    expect(generatePlayDescription(play, new Map())).toContain(' + 15-yard penalty on the opponent');
    expect(generatePlayDescription({ ...play, livePenalty: { team: 'us', yards: 10, enforcedFrom: 'previous_spot' } }, new Map())).toContain('+ 10-yard penalty on us');
    expect(generatePlayDescription({ ...play, livePenalty: undefined }, new Map())).not.toContain('penalty');
  });

  describe('review fixes', () => {
    const stats = (plays: Play[]) => computeTeamStats(plays, calculateDrives(plays, { skipManual: true }));
    const flag = (o: Partial<Play>) => pen({ down: 1, yardsGained: 5, ...o });

    it('M1: a replayed penalty on 1st down is not a first down, even at the goal line', () => {
      expect(stats([flag({ startYardLine: 94, penaltyOn: 'offense' })]).ourStats.firstDowns).toBe(0);
      const seq = [
        P({ down: 1, startYardLine: 30, yardsGained: 0, playResult: PlayResult.PassIncomplete }),
        flag({ startYardLine: 30, penaltyOn: 'offense' }),
        flag({ startYardLine: 25, penaltyOn: 'defense' }),
      ];
      expect(stats(seq).ourStats.firstDowns).toBe(0);
      expect(stats([flag({ startYardLine: 30, yardsGained: 15, penaltyOn: 'defense' })]).ourStats.firstDowns).toBe(1);
      expect(stats([flag({ startYardLine: 30, yardsGained: 5, penaltyOn: 'defense' })]).ourStats.firstDowns).toBe(0);
    });

    it('M2: the automatic touchdown, in both directions', () => {
      const lpEnd = { team: 'opponent' as const, yards: 5, enforcedFrom: 'end_of_play' as const };
      const lpPrev = { team: 'us' as const, yards: 10, enforcedFrom: 'previous_spot' as const };
      // ours: reaches the end zone
      expect(resolveAutoTouchdown(PlayType.Offense, PlayResult.Run, 90, 10, lpEnd)).toEqual({ playResult: PlayResult.RunTouchdown, livePenalty: undefined });
      expect(resolveAutoTouchdown(PlayType.Offense, PlayResult.PassCompleted, 90, 12, lpEnd).playResult).toBe(PlayResult.PassTouchdown);
      expect(resolveAutoTouchdown(PlayType.Offense, PlayResult.Run, 90, 10, undefined)).toEqual({ playResult: PlayResult.RunTouchdown, livePenalty: undefined });
      expect(resolveAutoTouchdown(PlayType.Offense, PlayResult.Run, 90, 10, lpPrev)).toEqual({ playResult: PlayResult.Run, livePenalty: lpPrev });
      // short of the goal line: the penalty stays
      expect(resolveAutoTouchdown(PlayType.Offense, PlayResult.Run, 80, 10, lpEnd)).toEqual({ playResult: PlayResult.Run, livePenalty: lpEnd });
      // theirs: an opponent snap reaching our goal line (0)
      const theirEnd = { team: 'us' as const, yards: 5, enforcedFrom: 'end_of_play' as const };
      const theirPrev = { team: 'opponent' as const, yards: 5, enforcedFrom: 'previous_spot' as const };
      expect(resolveAutoTouchdown(PlayType.Defense, PlayResult.DefenseTackle, 10, 10, theirEnd)).toEqual({ playResult: PlayResult.OpponentScored, livePenalty: undefined });
      expect(resolveAutoTouchdown(PlayType.Defense, PlayResult.DefensePassDefended, 10, 12, theirEnd).playResult).toBe(PlayResult.OpponentScored);
      expect(resolveAutoTouchdown(PlayType.Defense, PlayResult.DefenseTackle, 10, 10, theirPrev)).toEqual({ playResult: PlayResult.DefenseTackle, livePenalty: theirPrev });
      expect(resolveAutoTouchdown(PlayType.Defense, PlayResult.DefenseTackle, 40, 10, theirEnd).livePenalty).toEqual(theirEnd);
    });

    it('m2: signed penalties count the enforced yards, legacy ones what was typed', () => {
      const signed = stats([flag({ startYardLine: 6, yardsGained: 10, penaltyOn: 'offense' })]);
      expect(signed.ourStats.penaltyYards).toBe(3);
      const theirs = stats([D({ down: 1, startYardLine: 96, yardsGained: 5, playResult: PlayResult.PenaltyAccepted, penaltySigned: true, penaltyOn: 'offense' })]);
      expect(theirs.opponentStats.penaltyYards).toBe(2);
      const legacy = stats([P({ down: 1, startYardLine: 6, yardsGained: -10, playResult: PlayResult.PenaltyAccepted, penaltyOn: 'offense' })]);
      expect(legacy.ourStats.penaltyYards).toBe(10);
    });

    it('m3: yards are a whole number from 1 to 99, and auto first down with loss of down is rejected', () => {
      const d = { ...emptyLivePenaltyDraft(), enabled: true, team: 'us' as const };
      for (const bad of ['', '0', '100', '1000', '1.5', '-5', 'abc']) expect(livePenaltyError({ ...d, yards: bad })).toMatch(/1 to 99/);
      for (const ok of ['1', '15', '99']) expect(livePenaltyError({ ...d, yards: ok })).toBeNull();
      expect(livePenaltyError({ ...d, yards: '10', autoFirstDown: true, lossOfDown: true })).toMatch(/both/i);
      expect(draftToLivePenalty({ ...d, yards: '0' })).toBeUndefined();
      expect(draftToLivePenalty({ ...d, yards: '100' })).toBeUndefined();
    });

    it('m4: the description shows the ENFORCED yards, and inches under a yard', () => {
      const lp = (yards: number, team: 'us' | 'opponent') => ({ team, yards, enforcedFrom: 'end_of_play' as const });
      const run = (startYardLine: number, l: NonNullable<Play['livePenalty']>) => generatePlayDescription(P({ playResult: PlayResult.Run, startYardLine, yardsGained: 0, livePenalty: l }), new Map());
      expect(run(50, lp(15, 'opponent'))).toContain(' + 15-yard penalty on the opponent');
      expect(run(94, lp(15, 'opponent'))).toContain(' + 3-yard penalty on the opponent (half the distance)');
      expect(run(1, lp(10, 'us'))).toContain('penalty on us, inches (half the distance)');
    });
  });

  describe('form helpers', () => {
    it('a draft needs a team and yards before Save; defaults follow the team', () => {
      const d = { ...emptyLivePenaltyDraft(), enabled: true };
      expect(livePenaltyError(d)).toMatch(/team/i);
      expect(livePenaltyError({ ...d, team: 'us' })).toMatch(/yards/i);
      expect(livePenaltyError({ ...d, team: 'us', yards: '10' })).toBeNull();
      expect(livePenaltyError(emptyLivePenaltyDraft())).toBeNull();
      expect(draftToLivePenalty({ ...d, team: 'opponent', yards: '15' })).toEqual({ team: 'opponent', yards: 15, enforcedFrom: 'end_of_play' });
      expect(draftToLivePenalty({ ...d, team: 'us', yards: '10', autoFirstDown: true, lossOfDown: true }))
        .toEqual({ team: 'us', yards: 10, enforcedFrom: 'previous_spot', autoFirstDown: true, lossOfDown: true });
      expect(draftToLivePenalty({ ...d, team: 'us', yards: '10', enforcedFrom: 'end_of_play' })?.enforcedFrom).toBe('end_of_play');
      expect(draftToLivePenalty(emptyLivePenaltyDraft())).toBeUndefined();
      const lp = { team: 'us' as const, yards: 5, enforcedFrom: 'end_of_play' as const, lossOfDown: true };
      expect(draftToLivePenalty(draftFromLivePenalty(lp))).toEqual(lp);
    });

    it('the preview shows the resulting spot and down & distance', () => {
      const trial = P({ down: 1, startYardLine: 6, yardsGained: 4, playResult: PlayResult.Run, livePenalty: { team: 'us', yards: 10, enforcedFrom: 'previous_spot' } });
      expect(livePenaltyPreview([], trial)).toBe('Our ball at own 3, 1st & 13');
    });
  });
});

describe('W5-04: opponent field goals', () => {
  it('good: opponent +3, we receive the kickoff; missed: our ball at the spot', () => {
    expect(getFootballRule(PlayResult.OpponentFieldGoalGood)).toMatchObject({ score: { us: 0, opponent: 3 }, nextSituation: 'receive_kickoff', driveEnds: true });
    expect(getFootballRule(PlayResult.OpponentFieldGoalMissed)).toMatchObject({ score: { us: 0, opponent: 0 }, nextSituation: 'offense_1st_10_spot', driveEnds: true });
    expect(after(D({ playResult: PlayResult.OpponentFieldGoalMissed, startYardLine: 70, yardsGained: 0 }))).toMatchObject({ startYardLine: 70, isOurDrive: true, down: 1 });
    expect(after(D({ playResult: PlayResult.OpponentFieldGoalGood, startYardLine: 70 }))).toMatchObject({ startYardLine: 0, isOurDrive: false });
  });
  it('is offered in the Defense list, under kicking', () => {
    const group = getPlayResultOptionsForType(PlayType.Defense).find(g => g.options.includes(PlayResult.OpponentFieldGoalGood));
    expect(group?.options).toEqual([PlayResult.OpponentFieldGoalGood, PlayResult.OpponentFieldGoalMissed]);
  });
  it('ends the opponent drive; not a scrimmage snap, no downs, no yards, no first down', () => {
    const plays = [
      D({ down: 1, startYardLine: 70, yardsGained: 3, playResult: PlayResult.DefenseTackle }),
      D({ down: 2, startYardLine: 67, yardsGained: 2, playResult: PlayResult.DefenseTackle }),
      D({ down: 4, startYardLine: 65, yardsGained: 0, playResult: PlayResult.OpponentFieldGoalGood }),
      S({ startYardLine: 0, playResult: PlayResult.KickReturn, yardsGained: 25 }),
    ];
    const drives = calculateDrives(plays);
    expect(drives).toHaveLength(2);
    expect(drives[0].team).toBe(PlayType.Defense);
    expect(drives[0].plays).toHaveLength(3);
    const { opponentStats } = computeTeamStats(plays, drives);
    expect(opponentStats.totalYards).toBe(5);
    expect(opponentStats.fourthDownAttempts).toBe(0);
    expect(opponentStats.firstDowns).toBe(0);
    const missed = computeTeamStats([D({ down: 4, startYardLine: 65, playResult: PlayResult.OpponentFieldGoalMissed })], calculateDrives([D({ down: 4, startYardLine: 65, playResult: PlayResult.OpponentFieldGoalMissed })]));
    expect(missed.opponentStats.fourthDownAttempts).toBe(0);
  });
  it('has a description', () => {
    expect(generatePlayDescription(D({ playResult: PlayResult.OpponentFieldGoalGood }), new Map())).toMatch(/GOOD/);
    expect(generatePlayDescription(D({ playResult: PlayResult.OpponentFieldGoalMissed }), new Map())).toMatch(/NO GOOD/);
  });
});

describe('W5-05: kickoff touchback received', () => {
  it('we start at our 25, like our own touchback', () => {
    expect(getFootballRule(PlayResult.KickoffTouchbackReceived)).toMatchObject({ nextSituation: 'offense_1st_10_own_25', nextTab: PlayType.Offense, driveEnds: true });
    expect(after(S({ playResult: PlayResult.KickoffTouchbackReceived, startYardLine: 0 }))).toMatchObject({ startYardLine: 25, isOurDrive: true, down: 1, distance: 10 });
    expect(allOptions(PlayType.SpecialTeams)).toContain(PlayResult.KickoffTouchbackReceived);
    expect(PlayResult.KickoffTouchbackReceived).toBe('Kickoff - Touchback (Received)');
  });
});

describe('W5-06: we recover their muff or fumble on a kick', () => {
  it('both give us the ball at the spot', () => {
    for (const r of [PlayResult.PuntMuffRecovered, PlayResult.KickoffFumbleRecovered]) {
      expect(getFootballRule(r)).toMatchObject({ nextSituation: 'offense_1st_10_spot', nextTab: PlayType.Offense, driveEnds: true });
      expect(after(S({ playResult: r, startYardLine: 35, yardsGained: 30 }))).toMatchObject({ startYardLine: 65, isOurDrive: true, down: 1, distance: 10 });
      expect(allOptions(PlayType.SpecialTeams)).toContain(r);
    }
    expect(PlayResult.PuntMuffRecovered).toBe('Punt - Muff Recovered (by us)');
    expect(PlayResult.KickoffFumbleRecovered).toBe('Kickoff - Fumble Recovered (by us)');
  });
  it('count as an opponent turnover', () => {
    for (const r of [PlayResult.PuntMuffRecovered, PlayResult.KickoffFumbleRecovered]) {
      const plays = [S({ playResult: r, startYardLine: 35, yardsGained: 30 })];
      const { ourStats, opponentStats } = computeTeamStats(plays, calculateDrives(plays));
      expect(opponentStats.turnovers).toBe(1);
      expect(ourStats.turnovers).toBe(0);
    }
  });
  it('have descriptions', () => {
    expect(generatePlayDescription(S({ playResult: PlayResult.PuntMuffRecovered }), new Map())).toMatch(/muff/i);
    expect(generatePlayDescription(S({ playResult: PlayResult.KickoffFumbleRecovered }), new Map())).toMatch(/fumble/i);
  });
});

describe('Season rerun finding: a safety is not a first down', () => {
  it('neither safety counts as a first down (the free kick follows)', () => {
    const ours = [P({ playResult: PlayResult.OffensiveSafety, down: 2, startYardLine: 2, yardsGained: -3 })];
    const d1 = calculateDrives(ours);
    expect(earnedFirstDown(d1[0].plays.map(p => p.play), 0, true)).toBe(false);
    expect(computeTeamStats(ours, d1).ourStats.firstDowns).toBe(0);
    const theirs = [D({ playResult: PlayResult.DefensiveSafety, down: 2, startYardLine: 98, yardsGained: -3 })];
    const d2 = calculateDrives(theirs);
    expect(computeTeamStats(theirs, d2).opponentStats.firstDowns).toBe(0);
  });
});
