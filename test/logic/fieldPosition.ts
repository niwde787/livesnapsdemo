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
 * A penalty may never move the ball more than half the distance to the goal line it moves toward.
 * Coordinates: 0 = our goal line, 100 = the opponent's. Fractional spots are kept (half of 5 is 2.5);
 * nothing is rounded here. W5-01
 */
export const enforcePenalty = (spot: number, yards: number, towardOurGoal: boolean): number => {
    if (towardOurGoal) return spot - Math.min(yards, spot / 2);
    return spot + Math.min(yards, (100 - spot) / 2);
};

/** Down & distance text for display: "Goal", "inches" under one yard, otherwise whole yards (at least 1). W5-01 */
export const formatDistance = (distance: number | 'Goal'): string => {
    if (distance === 'Goal') return 'Goal';
    if (distance < 1) return 'inches';
    return String(Math.max(1, Math.round(distance)));
};

/** "1st & 10", "2nd & Goal", "1st & inches" */
export const formatDownAndDistance = (down: number, distance: number | 'Goal'): string => {
    const s = ['th', 'st', 'nd', 'rd'];
    const v = down % 100;
    const ord = down + (s[(v - 20) % 10] || s[v] || s[0]);
    return `${ord} & ${distance === 'Goal' ? 'Goal' : formatDistance(distance)}`;
};

/** A spot as a yard-line label for display ("own 3", "opp 2", "50"). Fractional spots are rounded. */
export const formatSpot = (spot: number): string => {
    const s = clamp(spot);
    if (s === 50) return '50';
    return s < 50 ? `own ${Math.round(s)}` : `opp ${Math.round(100 - s)}`;
};

// --- Penalty on a play that counts (W5-03) ---

const isTryResult = (r: string) => /PAT|Conv\.|2pt|Conversion/.test(r);
const NO_LIVE_PENALTY_SITUATIONS = new Set(['pat', 'defend_pat', 'kickoff', 'receive_kickoff']);

/** Can a "penalty on this play" be recorded with this result? Not on penalty results, tries or plays that lead to a try or kickoff. */
export const canHaveLivePenalty = (result?: string): boolean => {
    if (!result) return false;
    if (result === PlayResult.PenaltyAccepted || result === PlayResult.PenaltyDeclined || result === PlayResult.PenaltyOffsetting || result === PlayResult.ManualAdjustment) return false;
    if (isTryResult(result)) return false;
    return !NO_LIVE_PENALTY_SITUATIONS.has(getFootballRule(result).nextSituation);
};

/** The play's live penalty, when it is allowed for its result. */
export const activeLivePenalty = (play: Pick<Play, 'livePenalty' | 'playResult'>): NonNullable<Play['livePenalty']> | undefined => {
    const lp = play.livePenalty;
    if (!lp || !(Number.isFinite(lp.yards) && lp.yards >= 0)) return undefined;
    return canHaveLivePenalty(play.playResult) ? lp : undefined;
};

/**
 * Where the live penalty is enforced from. "Previous spot" only holds while the offense keeps the ball
 * (a turnover on downs keeps it too); on plays that change possession it is always the end of the play.
 */
export const livePenaltyBase = (play: Pick<Play, 'livePenalty' | 'playResult'>): 'previous_spot' | 'end_of_play' | undefined => {
    const lp = activeLivePenalty(play);
    if (!lp) return undefined;
    if (lp.enforcedFrom !== 'previous_spot') return 'end_of_play';
    const rule = getFootballRule(play.playResult || '');
    return rule.nextSituation === 'keep' || play.playResult === PlayResult.TurnoverOnDowns ? 'previous_spot' : 'end_of_play';
};

type SpotPlay = Pick<Play, 'type' | 'yardsGained' | 'playResult' | 'penaltyOn' | 'penaltySigned' | 'startYardLine' | 'livePenalty'>;

/** The end of the play before any live penalty: start + the play's own yards. */
const plainEnd = (play: SpotPlay, start: number) => {
    const y = play.yardsGained ?? 0;
    return clamp(start + (play.type !== PlayType.Defense ? y : -y));
};

/** Spot after a live penalty is enforced (team-fixed coordinates). */
const liveSpot = (play: SpotPlay, start: number): number => {
    const lp = activeLivePenalty(play)!;
    const base = livePenaltyBase(play) === 'previous_spot' ? start : plainEnd(play, start);
    return clamp(enforcePenalty(base, lp.yards, lp.team === 'us'));
};

/** The ENFORCED distance of a live penalty (after half the distance to the goal), for the penalty stats. */
export const livePenaltyYards = (play: SpotPlay): number => {
    const lp = activeLivePenalty(play);
    if (!lp) return 0;
    if (play.startYardLine === undefined) return lp.yards; // no spot to enforce from: the declared distance
    const start = play.startYardLine;
    const base = livePenaltyBase(play) === 'previous_spot' ? start : plainEnd(play, start);
    return Math.abs(liveSpot(play, start) - base);
};

/**
 * Yards the ball moved for the team that snapped it.
 * Accepted penalties: the entered number is the penalty distance, so its direction comes from
 * who committed it (on the offense = backward, on the defense = forward). Before Wave 2 the
 * number was always added, so offensive penalties moved the ball forward. (LOG-07)
 * Offsetting penalties don't move the ball.
 * With `start` (the play's start spot) the distance is the ENFORCED one: never more than half the
 * distance to the goal line the ball moves toward, so drive yards match the spot change. W5-01
 */
export const offenseYards = (play: Pick<Play, 'yardsGained' | 'playResult' | 'penaltyOn' | 'penaltySigned'> & Partial<Pick<Play, 'type' | 'livePenalty'>>, start?: number): number => {
    const y = play.yardsGained ?? 0;
    if (isOffsettingPenalty(play)) return 0;
    const isDefense = play.type === PlayType.Defense;
    const lp = activeLivePenalty(play);
    if (lp) {
        if (start !== undefined) {
            const spot = liveSpot(play as SpotPlay, start);
            return isDefense ? start - spot : spot - start;
        }
        // No start spot: the plain, unlimited distance.
        const towardOurGoal = lp.team === 'us';
        const signed = (towardOurGoal ? -lp.yards : lp.yards) * (isDefense ? -1 : 1);
        return livePenaltyBase(play) === 'previous_spot' ? signed : y + signed;
    }
    // Penalties saved before Wave 2 stored the yards with the sign the coach typed (+ forward),
    // and "penalty on" often defaulted to offense, so their stored sign is kept. W2-R-03
    if (isAcceptedPenalty(play) && play.penaltySigned && play.penaltyOn) {
        if (start !== undefined) {
            // The penalized team decides the direction. On our snaps "offense" is us; on theirs it is them.
            const onUs = isDefense ? play.penaltyOn === 'defense' : play.penaltyOn === 'offense';
            const spot = clamp(enforcePenalty(start, Math.abs(y), onUs));
            return isDefense ? start - spot : spot - start;
        }
        return play.penaltyOn === 'offense' ? -Math.abs(y) : Math.abs(y);
    }
    return y;
};

/** Where the ball ends up, in team-fixed coordinates. */
export const endSpot = (play: SpotPlay, fallbackStart = 0): number => {
    const start = play.startYardLine ?? fallbackStart;
    if (activeLivePenalty(play)) return liveSpot(play, start);
    const moved = offenseYards(play, play.startYardLine);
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
/**
 * Walk a drive to the end spot of its last play and the line to gain of the current series.
 * Returns null when there are no drive plays.
 */
const walkSeries = (drivePlays: Play[], isOurDrive: boolean): { end: number; lineToGain: number } | null => {
    if (!drivePlays || drivePlays.length === 0) return null;
    const dir = isOurDrive ? 1 : -1;
    const reached = (spot: number, lineToGain: number) => (dir > 0 ? spot >= lineToGain : spot <= lineToGain);
    let lineToGain: number | null = null;
    let prev: Play | null = null;
    let prevEnd = isOurDrive ? 25 : 75;
    for (const p of drivePlays) {
        const start = p.startYardLine ?? prevEnd;
        // A 1st-down penalty that is replayed (e.g. 1st & 20 after holding) keeps the same series.
        const prevLive = prev ? activeLivePenalty(prev) : undefined;
        const prevRepeatedFirstDown = !!prev && (isAcceptedPenalty(prev) || !!prevLive)
            && !prev.isAutoFirstDown && !prevLive?.autoFirstDown && prev.down === 1
            && lineToGain !== null && !reached(prevEnd, lineToGain);
        if (lineToGain === null || (p.down === 1 && !prevRepeatedFirstDown)) {
            lineToGain = start + dir * 10;
        }
        prevEnd = endSpot(p, start);
        prev = p;
    }
    return { end: prevEnd, lineToGain: lineToGain as number };
};

/** Did the last play of the drive reach the line to gain of its series (or earn an automatic first down)? */
export const reachedLineToGain = (drivePlays: Play[], isOurDrive: boolean): boolean => {
    const w = walkSeries(drivePlays, isOurDrive);
    if (!w) return false;
    const last = drivePlays[drivePlays.length - 1];
    if (last.isAutoFirstDown || activeLivePenalty(last)?.autoFirstDown) return true;
    return isOurDrive ? w.end >= w.lineToGain : w.end <= w.lineToGain;
};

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
    const live = activeLivePenalty(lastPlay);
    // A live penalty also moves a fixed starting spot (touchback, own 20...). W5-03
    const pen = (spot: number) => (live ? clamp(enforcePenalty(spot, live.yards, live.team === 'us')) : spot);

    switch (rule.nextSituation) {
        case 'pat':
            return { down: 1, startYardLine: 97, distance: 'Goal', isOurDrive: true };
        case 'defend_pat':
            return { down: 1, startYardLine: 3, distance: 'Goal', isOurDrive: false };
        case 'kickoff':
            // After a safety against us WE free-kick from our 20; the youth kickoff line (40) otherwise. W5-02
            return { down: 1, startYardLine: lastPlay.playResult === PlayResult.OffensiveSafety ? 20 : 40, distance: 10, isOurDrive: true };
        case 'receive_kickoff':
            return { down: 1, startYardLine: 0, distance: 10, isOurDrive: false };
        case 'offense_1st_10_spot':
            return firstAndTen(lastEnd, true);
        case 'offense_1st_10_own_20':
            return firstAndTen(pen(20), true);
        case 'offense_1st_10_own_25':
            return firstAndTen(pen(25), true);
        // LOG-05: the opponent takes over where the ball is. These used to flip the spot
        // (100 - spot) or use OUR 20/25, so a 20-yard opponent run could be auto-scored as a TD.
        case 'defense_1st_10_spot':
            return firstAndTen(lastEnd, false);
        case 'turnover_on_downs':
            // Accepting the foul replays the down (declining gives the ball over), unless the down is lost. W5-R
            if (live && !live.lossOfDown) break;
            return firstAndTen(lastEnd, false);
        case 'defense_1st_10_own_20':
            return firstAndTen(pen(80), false); // the opponent's own 20
        case 'defense_1st_10_own_25':
            return firstAndTen(pen(75), false); // the opponent's own 25
        case 'keep':
        default:
            break;
    }

    const walk = walkSeries(drivePlays ?? [], isOurDrive);
    if (!walk) return DEFAULT_NEXT_PLAY_STATE;

    const dir = isOurDrive ? 1 : -1;
    const reached = (spot: number, lineToGain: number) => (dir > 0 ? spot >= lineToGain : spot <= lineToGain);
    const end = walk.end;
    const ltg = walk.lineToGain;

    if (lastPlay.isAutoFirstDown || live?.autoFirstDown || reached(end, ltg)) {
        return firstAndTen(end, isOurDrive);
    }

    const penalty = isAcceptedPenalty(lastPlay);
    const offsetting = isOffsettingPenalty(lastPlay);

    // 4th down not converted on a real play: the other team takes over at the spot (no flip). LOG-05
    // A penalty on 4th down replays the down instead. LOG-08
    if (!penalty && !offsetting && !live && lastPlay.down === 4) {
        return firstAndTen(end, !isOurDrive);
    }
    // A live penalty on 4th down replays it; with loss of down the other team takes over at the spot. W5-03
    if (live && lastPlay.down === 4 && live.lossOfDown) {
        return firstAndTen(end, !isOurDrive);
    }

    // Penalties replay the down unless "loss of down" is set; they never add a down by themselves. LOG-07
    // A live penalty replays the down the same way (the foul wipes the down out unless it is lost). W5-03
    const down = lastPlay.down ?? 1;
    const nextDown = live
        ? (live.lossOfDown ? down + 1 : down)
        : penalty
            ? (lastPlay.isLossOfDown ? down + 1 : down)
            : offsetting ? down : down + 1;

    // Spots can be fractional after a half-the-distance penalty, so the distance is not rounded here
    // (the display rounds it, and says "inches" under a yard). W5-01
    let distance: number | 'Goal' = dir * (ltg - end);
    if (distance >= yardsToGoal(end, isOurDrive)) distance = 'Goal';

    return { down: nextDown, startYardLine: end, distance, isOurDrive };
};
