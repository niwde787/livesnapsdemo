// Pure game-logic helpers extracted from GameStateContext so they can be unit tested.
// (Wave 1 — see livesnaps/relay in the Apps Dev project.)
import { PlayResult, PlayType } from '../types';
import { getFootballRule } from '../rules';

/**
 * Next free week id in the app's `WK{n}` format. Uses the highest number among every
 * id the team has ever used (not the count of weeks), so a new event can never reuse
 * the id of an existing or deleted game. (LOG-03)
 */
export const nextWeekId = (usedIds: Iterable<string>): string => {
    const used = new Set(usedIds);
    let max = 0;
    for (const id of used) {
        const m = /^WK(\d+)$/.exec(id);
        if (m) max = Math.max(max, parseInt(m[1], 10));
    }
    let n = max + 1;
    while (used.has(`WK${n}`)) n++;
    return `WK${n}`;
};

const PENALTY_RESULTS = new Set<string>([
    PlayResult.PenaltyAccepted,
    PlayResult.PenaltyDeclined,
    PlayResult.PenaltyOffsetting,
    PlayResult.ManualAdjustment,
]);

/**
 * "Smart 4th down": an offensive 4th-down play that falls short becomes Turnover on Downs.
 * Only ordinary plays qualify — results whose rule keeps the drive going. Penalties,
 * manual adjustments, scores, turnovers and kicks are never rewritten. (LOG-08)
 */
export const shouldConvertToTurnoverOnDowns = (play: {
    type: PlayType | string;
    down?: number | null;
    playResult?: PlayResult | string;
}, gainedFirstDown: boolean): boolean => {
    if (play.type !== PlayType.Offense) return false;
    if (play.down !== 4) return false;
    if (gainedFirstDown) return false;
    if (!play.playResult) return false;
    if (PENALTY_RESULTS.has(play.playResult as string)) return false;
    const rule = getFootballRule(play.playResult);
    return rule.nextSituation === 'keep' && !rule.driveEnds;
};

/**
 * What the debounced autosave compares to decide whether anything changed.
 * While the clock runs, the per-second game time is left out, so clock ticks no
 * longer restart the save timer (nothing was ever saved while the clock ran). The
 * current game time is still written with each save. (LOG-04)
 */
export const saveSignature = (state: Record<string, unknown>, clockRunning: boolean): string => {
    const { gameTime, ...rest } = state;
    return JSON.stringify(clockRunning ? rest : { ...rest, gameTime });
};

/**
 * Quarter, game time and id (timestamp) for a play inserted before position `index`, so it sorts
 * between its neighbours. Plays sort by quarter, then game time (descending), then timestamp.
 * The new play copies a neighbour's quarter and time and takes a timestamp between theirs.
 * (LOG-13 / W2-R-05: a fresh Date.now() put it after every play with the same time.)
 */
export const insertionSlot = (
    history: { quarter?: number; gameTime?: string; timestamp: number }[],
    index: number,
): { quarter?: number; gameTime?: string; timestamp: number } | null => {
    const before = index > 0 ? history[index - 1] : undefined;
    const after = history[index];
    if (!before && !after) return null;
    const used = new Set(history.map(p => p.timestamp));
    const sameSlot = (a?: { quarter?: number; gameTime?: string }, b?: { quarter?: number; gameTime?: string }) =>
        !!a && !!b && a.quarter === b.quarter && a.gameTime === b.gameTime;

    if (before) {
        // Between `before` and `after` when they share quarter and time; otherwise just after `before`.
        const upper = sameSlot(before, after) ? after!.timestamp : Number.POSITIVE_INFINITY;
        let ts = Number.isFinite(upper) ? before.timestamp + Math.max(1, Math.floor((upper - before.timestamp) / 2)) : before.timestamp + 1;
        while (used.has(ts) && ts + 1 < upper) ts++;
        if (used.has(ts) || ts >= upper) return null; // no room between them
        return { quarter: before.quarter, gameTime: before.gameTime, timestamp: ts };
    }
    // Before the very first play: same quarter and time as it, smaller timestamp.
    let ts = after!.timestamp - 1;
    while (used.has(ts)) ts--;
    return { quarter: after!.quarter, gameTime: after!.gameTime, timestamp: ts };
};

/**
 * The automatic touchdown when a play reaches the end zone, and what happens to a live penalty on it.
 * - No live penalty, or one enforced from the END of the play: a run or catch that reaches the goal line
 *   becomes the touchdown result, and the penalty is dropped (a foul after a score is out of scope).
 * - Enforced from the PREVIOUS spot: the play is wiped out, so nothing converts and the penalty stays.
 * Works for both teams: our Offense reaching 100, and an opponent snap (Defense play) reaching 0. W5-R
 */
export const resolveAutoTouchdown = <L extends { enforcedFrom: string } | undefined>(
    playType: PlayType | string,
    playResult: PlayResult | undefined,
    startLine: number,
    yardsGained: number,
    livePenalty: L,
): { playResult: PlayResult | undefined; livePenalty: L | undefined } => {
    if (livePenalty && livePenalty.enforcedFrom === 'previous_spot') return { playResult, livePenalty };
    let result = playResult;
    if (playType === PlayType.Offense) {
        if (startLine + yardsGained >= 100) {
            if (playResult === PlayResult.Run || playResult === PlayResult.RunOutOfBounds) result = PlayResult.RunTouchdown;
            else if (playResult === PlayResult.PassCompleted || playResult === PlayResult.PassCompletedOutOfBounds) result = PlayResult.PassTouchdown;
        }
    } else if (playType === PlayType.Defense) {
        if (startLine - yardsGained <= 0) {
            if (playResult === PlayResult.DefenseTackle || playResult === PlayResult.DefensePassDefended) result = PlayResult.OpponentScored;
        }
    }
    return { playResult: result, livePenalty: result !== playResult ? undefined : livePenalty };
};
