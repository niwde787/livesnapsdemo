import { describe, it, expect } from 'vitest';
import { computeNextPlayState, endSpot, offenseYards } from '../../logic/fieldPosition';
import { PlayResult, PlayType, Play } from '../../types';

const P = (o: Partial<Play>): Play => ({ type: PlayType.Offense, formationName: 'I', playerIds: new Set(), yardsGained: 0, timestamp: 0, ...o } as Play);
const D = (o: Partial<Play>): Play => P({ type: PlayType.Defense, ...o });
const next = (plays: Play[], ours = true) => computeNextPlayState(plays[plays.length - 1], plays, ours);
const after = (last: Play) => computeNextPlayState(last, undefined, true);

describe('LOG-05: change of possession keeps the real field position', () => {
  it('after our punt touchback the opponent starts at THEIR 20 (80)', () => {
    expect(after(P({ type: PlayType.SpecialTeams, playResult: PlayResult.PuntTouchback, startYardLine: 40 })))
      .toMatchObject({ startYardLine: 80, isOurDrive: false, down: 1, distance: 10 });
  });
  it('a 20-yard opponent run from their 20 is not a touchdown (no flip)', () => {
    const s = next([D({ down: 1, startYardLine: 80, yardsGained: 20, playResult: PlayResult.DefenseTackle })], false);
    expect(s).toMatchObject({ down: 1, startYardLine: 60, distance: 10, isOurDrive: false });
  });
  it('a punt downed at our opponent\'s 30 (spot 70) gives them the ball at 70', () => {
    expect(after(P({ type: PlayType.SpecialTeams, playResult: PlayResult.Punt, startYardLine: 35, yardsGained: 35 })))
      .toMatchObject({ startYardLine: 70, isOurDrive: false });
  });
  it('interception thrown at their 40 (spot 60): opponent starts at 60', () => {
    expect(after(P({ playResult: PlayResult.InterceptionThrown, startYardLine: 55, yardsGained: 5 })))
      .toMatchObject({ startYardLine: 60, isOurDrive: false });
  });
  it('failed 4th down: the other team takes over at the spot', () => {
    const s = next([P({ down: 1, startYardLine: 50, yardsGained: 2 }), P({ down: 2, startYardLine: 52, yardsGained: 2 }),
      P({ down: 3, startYardLine: 54, yardsGained: 1 }), P({ down: 4, startYardLine: 55, yardsGained: 1, playResult: PlayResult.Run })]);
    expect(s).toMatchObject({ startYardLine: 56, isOurDrive: false, down: 1 });
  });
  it('our takeaway: we start at the spot', () => {
    expect(after(D({ playResult: PlayResult.Interception, startYardLine: 45, yardsGained: 0 })))
      .toMatchObject({ startYardLine: 45, isOurDrive: true });
  });
});

describe('LOG-07: penalties', () => {
  it('defensive offside, 5 yards on 1st & 10 at 30 -> 1st & 5 at 35', () => {
    expect(next([P({ down: 1, startYardLine: 30, yardsGained: 5, playResult: PlayResult.PenaltyAccepted, penaltySigned: true, penaltyOn: 'defense' })]))
      .toMatchObject({ down: 1, startYardLine: 35, distance: 5 });
  });
  it('offensive holding, 10 yards (entered as 10 or -10) on 1st & 10 at 30 -> 1st & 20 at 20', () => {
    for (const y of [10, -10]) {
      expect(next([P({ down: 1, startYardLine: 30, yardsGained: y, playResult: PlayResult.PenaltyAccepted, penaltySigned: true, penaltyOn: 'offense', isRepeatDown: true })]))
        .toMatchObject({ down: 1, startYardLine: 20, distance: 20 });
    }
  });
  it('a play after a 1st & 20 still has to reach the original line to gain', () => {
    const s = next([
      P({ down: 1, startYardLine: 30, yardsGained: 10, playResult: PlayResult.PenaltyAccepted, penaltySigned: true, penaltyOn: 'offense' }),
      P({ down: 1, startYardLine: 20, yardsGained: 12, playResult: PlayResult.Run }),
    ]);
    expect(s).toMatchObject({ down: 2, startYardLine: 32, distance: 8 });
  });
  it('intentional grounding (loss of down) on 2nd & 7 at 33, 5 yards -> 3rd & 12 at 28', () => {
    expect(next([P({ down: 1, startYardLine: 30, yardsGained: 3 }), P({ down: 2, startYardLine: 33, yardsGained: 5, playResult: PlayResult.PenaltyAccepted, penaltySigned: true, penaltyOn: 'offense', isLossOfDown: true })]))
      .toMatchObject({ down: 3, startYardLine: 28, distance: 12 });
  });
  it('pass interference (auto 1st) -> 1st & 10 at the new spot', () => {
    expect(next([P({ down: 3, startYardLine: 40, yardsGained: 15, playResult: PlayResult.PenaltyAccepted, penaltySigned: true, penaltyOn: 'defense', isAutoFirstDown: true })]))
      .toMatchObject({ down: 1, startYardLine: 55, distance: 10 });
  });
  it('a penalty that gains enough yards is a first down', () => {
    expect(next([P({ down: 1, startYardLine: 30, yardsGained: 7 }), P({ down: 2, startYardLine: 37, yardsGained: 5, playResult: PlayResult.PenaltyAccepted, penaltySigned: true, penaltyOn: 'defense' })]))
      .toMatchObject({ down: 1, startYardLine: 42, distance: 10 });
  });
  it('a penalty on 4th down replays 4th down (no turnover)', () => {
    const s = next([P({ down: 4, startYardLine: 50, yardsGained: 5, playResult: PlayResult.PenaltyAccepted, penaltySigned: true, penaltyOn: 'defense' })]);
    expect(s).toMatchObject({ down: 4, startYardLine: 55, distance: 5, isOurDrive: true });
  });
  it('offsetting penalties replay the down from the same spot', () => {
    expect(next([P({ down: 2, startYardLine: 30, yardsGained: 15, playResult: PlayResult.PenaltyOffsetting })]))
      .toMatchObject({ down: 2, startYardLine: 30 });
  });
  it('penalties on the opponent\'s snaps move the ball the right way', () => {
    // We are on defense; their offense holds: ball moves back toward 100 (their goal line).
    expect(endSpot(D({ startYardLine: 60, yardsGained: 10, playResult: PlayResult.PenaltyAccepted, penaltySigned: true, penaltyOn: 'offense' }))).toBe(70);
    expect(endSpot(D({ startYardLine: 60, yardsGained: 5, playResult: PlayResult.PenaltyAccepted, penaltySigned: true, penaltyOn: 'defense' }))).toBe(55);
    expect(offenseYards(P({ yardsGained: 8, playResult: PlayResult.PenaltyDeclined }))).toBe(8);
  });
});

describe('ordinary downs, goal to go (LOG-25)', () => {
  it('2nd & 6 after a 4-yard run', () => {
    expect(next([P({ down: 1, startYardLine: 30, yardsGained: 4 })])).toMatchObject({ down: 2, startYardLine: 34, distance: 6 });
  });
  it('a first down inside the 10 is "& Goal"', () => {
    expect(next([P({ down: 3, startYardLine: 80, yardsGained: 15 })])).toMatchObject({ down: 1, startYardLine: 95, distance: 'Goal' });
  });
  it('opponent drive: distance counts toward 0', () => {
    expect(next([D({ down: 1, startYardLine: 60, yardsGained: 3 })], false)).toMatchObject({ down: 2, startYardLine: 57, distance: 7 });
  });
});

describe('LOG-15: 2-point try returns', () => {
  it('after we return their try, they kick off to us', () => {
    expect(computeNextPlayState(P({ type: PlayType.SpecialTeams, playResult: PlayResult.PAT_2pt_Return_Defense }), undefined, true))
      .toMatchObject({ startYardLine: 0, isOurDrive: false });
  });
  it('after they return our try, we kick off', () => {
    expect(computeNextPlayState(P({ type: PlayType.SpecialTeams, playResult: PlayResult.PAT_2pt_Return_Opponent }), undefined, true))
      .toMatchObject({ startYardLine: 40, isOurDrive: true });
  });
});

describe('W2-R-03: penalties saved before Wave 2 keep their typed sign', () => {
  it('+15 with the old default "offense" still moves the ball forward', () => {
    expect(next([P({ down: 2, startYardLine: 30, yardsGained: 15, playResult: PlayResult.PenaltyAccepted, penaltyOn: 'offense' })]))
      .toMatchObject({ down: 1, startYardLine: 45, distance: 10 });
  });
  it('-10 stays backward', () => {
    expect(endSpot(P({ startYardLine: 30, yardsGained: -10, playResult: PlayResult.PenaltyAccepted, penaltyOn: 'offense' }))).toBe(20);
  });
});
