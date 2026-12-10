// Field position, downs and distance (Wave 2). Pure functions, unit tested.
//
// Coordinate system used throughout the app: 0 = OUR goal line, 100 = the OPPONENT's goal line.
// Our offense moves toward 100; the opponent's offense (our "Defense" plays) moves toward 0.
// This is fixed per team, not per field end: charts flip the picture per quarter on their own.
import { Play, PlayResult, PlayType } from '../types';
import { getFootballRule } from '../rules';

export interface NextPlayState {
    down: number;
    startYardLine: number;
    distance: number | 'Goal';
    isOurDrive: boolean;
}

export const DEFAULT_NEXT_PLAY_STATE: NextPlayState = { down: 1, startYardLine: 25, distance: 10, isOurDrive: true };

const clamp = (n: number) => Math.max(0, Math.min(100, n));

export const isAcceptedPenalty = (p: Pick<Play, 'playResult'>) => p.playResult === PlayResult.PenaltyAccepted;
export const isOffsettingPenalty = (p: Pick<Play, 'playResult'>) => p.playResult === PlayResult.PenaltyOffsetting;
export const isManualAdjustment = (p: Pick<Play, 'playResult'>) => p.playResult === PlayResult.ManualAdjustment;

/**
 * Yards the ball moved for the team that snapped it.
 * Accepted penalties: the entered number is the penalty distance, so its direction comes from
 * who committed it (on the offense = backward, on the defense = forward). Before Wave 2 the
 * number was always added, so offensive penalties moved the ball forward. (LOG-07)
 * Offsetting penalties don't move the ball.
 */
export const offenseYards = (play: Pick<Play, 'yardsGained' | 'playResult' | 'penaltyOn' | 'penaltySigned'>): number => {
    const y = play.yardsGained ?? 0;
    if (isOffsettingPenalty(play)) return 0;
    // Penalties saved before Wave 2 stored the yards with the sign the coach typed (+ forward),
    // and "penalty on" often defaulted to offense, so their stored sign is kept. W2-R-03
    if (isAcceptedPenalty(play) && play.penaltySigned && play.penaltyOn) {
        return play.penaltyOn === 'offense' ? -Math.abs(y) : Math.abs(y);
    }
    return y;
};

/** Where the ball ends up, in team-fixed coordinates. */
export const endSpot = (play: Pick<Play, 'type' | 'yardsGained' | 'playResult' | 'penaltyOn' | 'penaltySigned' | 'startYardLine'>, fallbackStart = 0): number => {
    const start = play.startYardLine ?? fallbackStart;
    const moved = offenseYards(play);
    return clamp(start + (play.type !== PlayType.Defense ? moved : -moved));
};

const yardsToGoal = (spot: number, isOurDrive: boolean) => (isOurDrive ? 100 - spot : spot);
const firstAndTen = (spot: number, isOurDrive: boolean): NextPlayState => ({
    down: 1,
    startYardLine: spot,
    // Inside the 10, a new set of downs is "& Goal" (it used to say "& 10" at the 5). LOG-25
    distance: yardsToGoal(spot, isOurDrive) <= 10 ? 'Goal' : 10,
    isOurDrive,
});

/**
 * Suggested down, distance and spot for the next snap.
 * @param lastPlay   the last real play (manual score adjustments excluded)
 * @param drivePlays plays of the drive that contains lastPlay, in order (ending with lastPlay),
 *                   or undefined when lastPlay is not part of a drive
 * @param isOurDrive whether that drive is ours (not a Defense drive)
 */
export const computeNextPlayState = (lastPlay: Play | undefined, drivePlays: Play[] | undefined, isOurDrive: boolean): NextPlayState => {
    if (!lastPlay) return DEFAULT_NEXT_PLAY_STATE;

    const lastEnd = endSpot(lastPlay, 0);
    const rule = getFootballRule(lastPlay.playResult || '');

    switch (rule.nextSituation) {
        case 'pat':
            return { down: 1, startYardLine: 97, distance: 'Goal', isOurDrive: true };
        case 'defend_pat':
            return { down: 1, startYardLine: 3, distance: 'Goal', isOurDrive: false };
        case 'kickoff':
            return { down: 1, startYardLine: 40, distance: 10, isOurDrive: true };
        case 'receive_kickoff':
            return { down: 1, startYardLine: 0, distance: 10, isOurDrive: false };
        case 'offense_1st_10_spot':
            return firstAndTen(lastEnd, true);
        case 'offense_1st_10_own_20':
            return firstAndTen(20, true);
        case 'offense_1st_10_own_25':
            return firstAndTen(25, true);
        // LOG-05: the opponent takes over where the ball is. These used to flip the spot
        // (100 - spot) or use OUR 20/25, so a 20-yard opponent run could be auto-scored as a TD.
        case 'defense_1st_10_spot':
        case 'turnover_on_downs':
            return firstAndTen(lastEnd, false);
        case 'defense_1st_10_own_20':
            return firstAndTen(80, false); // the opponent's own 20
        case 'defense_1st_10_own_25':
            return firstAndTen(75, false); // the opponent's own 25
        case 'keep':
        default:
            break;
    }

    if (!drivePlays || drivePlays.length === 0) return DEFAULT_NEXT_PLAY_STATE;

    const dir = isOurDrive ? 1 : -1;
    const reached = (spot: number, lineToGain: number) => (dir > 0 ? spot >= lineToGain : spot <= lineToGain);

    // Walk the drive to find the line to gain of the current series.
    let lineToGain: number | null = null;
    let prev: Play | null = null;
    let prevEnd = isOurDrive ? 25 : 75;
    for (const p of drivePlays) {
        const start = p.startYardLine ?? prevEnd;
        // A 1st-down penalty that is replayed (e.g. 1st & 20 after holding) keeps the same series.
        const prevRepeatedFirstDown = !!prev && isAcceptedPenalty(prev) && !prev.isAutoFirstDown && prev.down === 1
            && lineToGain !== null && !reached(prevEnd, lineToGain);
        if (lineToGain === null || (p.down === 1 && !prevRepeatedFirstDown)) {
            lineToGain = start + dir * 10;
        }
        prevEnd = endSpot(p, start);
        prev = p;
    }
    const end = prevEnd;
    const ltg = lineToGain as number;

    if (lastPlay.isAutoFirstDown || reached(end, ltg)) {
        return firstAndTen(end, isOurDrive);
    }

    const penalty = isAcceptedPenalty(lastPlay);
    const offsetting = isOffsettingPenalty(lastPlay);

    // 4th down not converted on a real play: the other team takes over at the spot (no flip). LOG-05
    // A penalty on 4th down replays the down instead. LOG-08
    if (!penalty && !offsetting && lastPlay.down === 4) {
        return firstAndTen(end, !isOurDrive);
    }

    // Penalties replay the down unless "loss of down" is set; they never add a down by themselves. LOG-07
    const down = lastPlay.down ?? 1;
    const nextDown = penalty
        ? (lastPlay.isLossOfDown ? down + 1 : down)
        : offsetting ? down : down + 1;

    let distance: number | 'Goal' = Math.max(1, Math.round(dir * (ltg - end)));
    if (distance >= yardsToGoal(end, isOurDrive)) distance = 'Goal';

    return { down: nextDown, startYardLine: end, distance, isOurDrive };
};
