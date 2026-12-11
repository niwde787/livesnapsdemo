// Replays a real game, play by play, through the app's own football logic and compares every
// suggestion with what really happened. "Us" is one of the two teams; the other is the opponent.
// Coordinates follow the app: 0 = our goal line, 100 = the opponent's goal line.
import { Play, PlayResult, PlayType } from '../../types';
import { calculateDrives } from '../../utils';
import { computeNextPlayState, enforcePenalty, isManualAdjustment, NextPlayState, DEFAULT_NEXT_PLAY_STATE } from '../../logic/fieldPosition';
import { computeTeamStats } from '../../logic/teamStats';
import { getFootballRule } from '../../rules';

export interface PbpRow { [k: string]: string | null }

export interface Mismatch {
    index: number; qtr: string; time: string; desc: string;
    field: 'down' | 'distance' | 'spot' | 'possession';
    expected: string; got: string;
    /** What the app was told about the previous play (for grouping by cause). */
    prevResult?: string; prevDesc?: string; prevRow?: number; prevPenalty?: boolean;
}

export interface ReplayResult {
    plays: Play[];
    notes: { qtr: string; time: string; desc: string; note: string }[];
    checked: number;
    mismatches: Mismatch[];
    score: { us: number; opponent: number };
    stats: ReturnType<typeof computeTeamStats>;
}

const n = (v: string | null | undefined) => (v === null || v === undefined || v === '' || v === 'NA' ? NaN : Number(v));
const yes = (v: string | null | undefined) => v === '1' || v === '1.0';

/** App-style state after a history, exactly as the Game screen computes it (GameStateContext stateAfter). */
export const stateAfter = (history: Play[]): NextPlayState => {
    const drives = calculateDrives(history, { skipManual: true });
    let lastIndex = history.length - 1;
    while (lastIndex >= 0 && isManualAdjustment(history[lastIndex])) lastIndex--;
    if (lastIndex < 0) return DEFAULT_NEXT_PLAY_STATE;
    const drive = drives.find(d => d.plays.some(p => p.originalIndex === lastIndex));
    const isOurDrive = !drive || drive.team !== PlayType.Defense;
    return computeNextPlayState(history[lastIndex], drive?.plays.map(p => p.play), isOurDrive);
};

export function replayGame(rows: PbpRow[], us: string): ReplayResult {
    const plays: Play[] = [];
    const notes: ReplayResult['notes'] = [];
    const mismatches: Mismatch[] = [];
    let checked = 0;
    let ts = 1;

    // Team-fixed spot of a row: yardline_100 is measured from the snapping team's target goal line.
    const spotOf = (r: PbpRow) => {
        const y = n(r.yardline_100);
        return r.posteam === us ? 100 - y : y;
    };
    const isScrimmage = (r: PbpRow) => !Number.isNaN(n(r.down)) && (r.play_type === 'run' || r.play_type === 'pass' || r.play_type === 'qb_kneel' || r.play_type === 'qb_spike' || r.play_type === 'no_play' || r.play_type === 'punt' || r.play_type === 'field_goal');
    // Where the next possession really starts (the next snap with a down).
    const nextSnap = (i: number) => {
        for (let j = i + 1; j < rows.length; j++) { if (n(rows[j].qtr) >= 5) return undefined; if (isScrimmage(rows[j])) return rows[j]; }
        return undefined;
    };
    const takeoverSpot = (i: number) => { const r = nextSnap(i); return r ? spotOf(r) : NaN; };

    const base = (r: PbpRow, type: PlayType, result: PlayResult, startYardLine: number, yardsGained: number, extra: Partial<Play> = {}): Play => ({
        playerIds: new Set<string>(), type, formationName: '', timestamp: ts++,
        quarter: n(r.qtr), gameTime: r.time || undefined,
        down: Number.isNaN(n(r.down)) ? undefined : n(r.down),
        startYardLine, yardsGained, playResult: result, ...extra,
        ...({ __row: rowIndex } as any),
    });
    const note = (r: PbpRow, text: string) => notes.push({ qtr: r.qtr || '', time: r.time || '', desc: (r.desc || '').slice(0, 140), note: text });

    let rowIndex = -1;
    rows.forEach((r, i) => {
        rowIndex = i;
        if (n(r.qtr) >= 5) return; // overtime is a league-rule item: replay stops at the end of regulation
        const pt = r.play_type || '';
        const ours = r.posteam === us;
        const desc = r.desc || '';

        // Before adding a scrimmage snap, compare the app's suggestion with the real situation.
        if (isScrimmage(r) && pt !== 'no_play' || (pt === 'no_play' && yes(r.penalty) && !Number.isNaN(n(r.down)))) {
            if (plays.length > 0) {
                const s = stateAfter(plays);
                const realSpot = spotOf(r);
                const realDown = n(r.down);
                const realGoal = n(r.ydstogo) >= n(r.yardline_100);
                const realDist = realGoal ? 'Goal' : String(n(r.ydstogo));
                const last = plays[plays.length - 1];
                const lastRow = rows[(last as any).__row as number];
                const push = (field: Mismatch['field'], expected: string, got: string) =>
                    mismatches.push({ index: i, qtr: r.qtr || '', time: r.time || '', desc: desc.slice(0, 160), field, expected, got,
                        prevResult: String(last.playResult), prevDesc: (lastRow?.desc || '').slice(0, 200), prevRow: (last as any).__row, prevPenalty: !!last.livePenalty || last.playResult === PlayResult.PenaltyAccepted });
                checked++;
                if (s.isOurDrive !== ours) push('possession', ours ? us : 'opponent', s.isOurDrive ? us : 'opponent');
                else {
                    if (s.down !== realDown) push('down', String(realDown), String(s.down));
                    // A half-yard spot (after half the distance to the goal) shows as "13.5" where the data says 14.
                    const halfYardOk = typeof s.distance === 'number' && !Number.isInteger(s.distance) && Math.abs(s.distance - Number(realDist)) <= 0.5;
                    if (String(s.distance) !== realDist && !halfYardOk) push('distance', realDist, String(s.distance));
                    // The data rounds spots to whole yards: compare with a tolerance of 1 yard.
                    if (Math.abs(s.startYardLine - realSpot) > 1) push('spot', String(realSpot), String(s.startYardLine));
                }
            }
        }

        if (pt === '' ) return; // game start, quarter ends, two-minute warnings
        if (pt === 'no_play' && !yes(r.penalty)) return; // timeouts
        if (pt === 'no_play' && Number.isNaN(n(r.down))) { note(r, 'penalty on a kick or try (no down): its effect shows up in the next spot'); return; }

        const start = Number.isNaN(n(r.yardline_100)) ? NaN : spotOf(r);
        const yds = n(r.yards_gained) || 0;
        const type = ours ? PlayType.Offense : PlayType.Defense;
        const td = yes(r.touchdown);
        const usTD = td && r.td_team === us;
        const oppTD = td && !!r.td_team && r.td_team !== us;
        const safety = /SAFETY/.test(desc);
        const nxt = nextSnap(i);
        const take = takeoverSpot(i);
        const clampSpot = (v: number) => Math.max(0, Math.min(100, v));

        // An accepted penalty on a play that counts (not "declined", not "offsetting", not "No Play").
        const accepted = yes(r.penalty) && n(r.penalty_yards) > 0 && !/declined|offsetting|no play/i.test(desc) && !!r.penalty_team;
        const penTeam: 'us' | 'opponent' = r.penalty_team === us ? 'us' : 'opponent';
        const penYards = n(r.penalty_yards);
        const autoFD = yes(r.first_down_penalty);
        // Is there a kickoff or try between this row and the next snap (end of half, score)? Then the next snap does not show the penalty.
        const brokenBefore = (j: number) => { for (let k = i + 1; k < rows.length && k < j; k++) { const t = rows[k].play_type; if (t === 'kickoff' || t === 'extra_point') return true; } return false; };

        /**
         * Livepenalty for a play that counts. `dir` is +1 when the play type moves the ball up the field
         * (Offense, SpecialTeams) and -1 for Defense. `R` is where the next snap really starts.
         * With `tryBases` the two real enforcement spots are tried (previous spot, then end of play).
         * Otherwise (and when neither fits, as with an NFL spot foul) it is end-of-play with the play yards
         * set so that end + penalty = R.
         */
        const withPenalty = (dir: 1 | -1, R: number, naturalGained: number, tryBases: boolean, st: number = start): { gained: number; livePenalty?: Play['livePenalty'] } => {
            if (!accepted || Number.isNaN(R) || Number.isNaN(st)) return { gained: naturalGained };
            const toward = penTeam === 'us';
            const eff = (b: number) => enforcePenalty(b, penYards, toward);
            const lp = (enforcedFrom: 'previous_spot' | 'end_of_play'): NonNullable<Play['livePenalty']> =>
                ({ team: penTeam, yards: penYards, enforcedFrom, ...(autoFD || earnedFD ? { autoFirstDown: true } : {}), ...(/Intentional Grounding/i.test(desc) || countsDown ? { lossOfDown: true } : {}) });
            if (tryBases) {
                // The data rounds spots to whole yards, so half-yard results (2.5) match within half a yard.
                const endNat = clampSpot(st + dir * naturalGained);
                const errPrev = Math.abs(eff(st) - R), errEnd = Math.abs(eff(endNat) - R);
                if (errPrev <= 0.5 && errPrev <= errEnd) return { gained: naturalGained, livePenalty: lp('previous_spot') };
                if (errEnd <= 0.5) return { gained: naturalGained, livePenalty: lp('end_of_play') };
            }
            const baseEnd = clampSpot(R + (toward ? penYards : -penYards));
            note(r, `penalty ${penTeam} ${penYards}: neither the previous spot nor the end of the play fits (spot foul or fixed spot): end-of-play yards set so that the next spot is right`);
            return { gained: dir * (baseEnd - st), livePenalty: lp('end_of_play') };
        };
        // The down counts (loss of down in the app): intentional grounding, or a foul after the whistle that is enforced from the
        // end of the play. Read from the real next down; only for plays that keep the ball or fail on 4th down.
        let countsDown = false;
        // The play itself reached the line to gain before the foul (first_down flag), so the series stays a first down at the new spot.
        let earnedFD = false;
        const keptBallAfter = !!nxt && nxt.posteam === r.posteam && !brokenBefore(rows.indexOf(nxt)); // the kicking team still has the ball after a kick (negated kick)
        const kickPenaltyNegated = (): boolean => {
            // A foul that gives the kicking team the ball again (roughing, running into the kicker): the kick does not count.
            if (accepted && keptBallAfter) {
                plays.push(base(r, ours ? PlayType.Offense : PlayType.Defense, PlayResult.PenaltyAccepted, start, penYards, {
                    penaltySigned: true, penaltyOn: r.penalty_team === r.posteam ? 'offense' : 'defense', isAutoFirstDown: autoFD, isFlag: true,
                }));
                note(r, 'penalty gave the kicking team the ball back: logged as a penalty, the kick does not count');
                return true;
            }
            return false;
        };

        // ----- Accepted penalties that cancel the play
        if (pt === 'no_play') {
            plays.push(base(r, type, PlayResult.PenaltyAccepted, start, n(r.penalty_yards) || 0, {
                penaltySigned: true, penaltyOn: r.penalty_team === r.posteam ? 'offense' : 'defense',
                isAutoFirstDown: yes(r.first_down_penalty), isFlag: true,
            }));
            return;
        }

        // ----- Kickoffs (posteam = receiving team)
        if (pt === 'kickoff') {
            if (/No Play/i.test(desc)) { note(r, 'kickoff negated by a penalty (No Play): it is kicked again'); return; }
            const touchback = /Touchback/i.test(desc);
            if (/kicks onside/i.test(desc)) {
                const usHas = nxt?.posteam === us;
                if (!ours) {
                    const w = withPenalty(1, take, take - 35, false, 35);
                    plays.push(base(r, PlayType.SpecialTeams, usHas ? PlayResult.OnsideKickRecovered : PlayResult.OnsideKickLost, 35, w.gained, { livePenalty: w.livePenalty }));
                } else if (usHas) {
                    const w = withPenalty(1, take, take, false, 0);
                    plays.push(base(r, PlayType.SpecialTeams, PlayResult.KickReturn, 0, w.gained, { livePenalty: w.livePenalty }));
                } else {
                    note(r, 'NEW: the opponent recovers its own onside kick; the app has no result for it, OnsideKickLost is used for the situation (their ball at the spot)');
                    const w = withPenalty(1, take, take, false, 0);
                    plays.push(base(r, PlayType.SpecialTeams, PlayResult.OnsideKickLost, 0, w.gained, { livePenalty: w.livePenalty }));
                }
                return;
            }
            if (!ours) {
                // We kick off from our 35.
                if (oppTD) {
                    plays.push(base(r, PlayType.SpecialTeams, PlayResult.KickoffReturnTD_Opponent, 35, 0));
                } else if (nxt?.posteam === us && !/touchdown/i.test(desc) && !brokenBefore(rows.indexOf(nxt))) {
                    const w = withPenalty(1, take, take - 35, false, 35);
                    plays.push(base(r, PlayType.SpecialTeams, PlayResult.KickoffFumbleRecovered, 35, w.gained, { livePenalty: w.livePenalty }));
                } else {
                    const w = withPenalty(1, take, take - 35, false, 35);
                    if (touchback && !w.livePenalty) plays.push(base(r, PlayType.SpecialTeams, PlayResult.KickoffTouchback, 35, 0));
                    else plays.push(base(r, PlayType.SpecialTeams, PlayResult.KickoffTackle, 35, w.gained, { livePenalty: w.livePenalty }));
                }
            } else {
                // They kick to us. The app measures a return from our goal line.
                if (usTD) plays.push(base(r, PlayType.SpecialTeams, PlayResult.KickReturnTD, 0, 100));
                else if (nxt && nxt.posteam !== us) {
                    note(r, 'NEW: we lose the ball on a kick-return fumble; the app has no result for it, MuffedPuntLost is used for the situation (their ball at the spot)');
                    plays.push(base(r, PlayType.SpecialTeams, PlayResult.MuffedPuntLost, 0, take));
                } else if (touchback) {
                    const w = withPenalty(1, take, 25, false, 0);
                    if (w.livePenalty) plays.push(base(r, PlayType.SpecialTeams, PlayResult.KickReturn, 0, w.gained, { livePenalty: w.livePenalty }));
                    else plays.push(base(r, PlayType.SpecialTeams, PlayResult.KickoffTouchbackReceived, 0, 0));
                } else {
                    const w = withPenalty(1, take, take, false, 0);
                    plays.push(base(r, PlayType.SpecialTeams, PlayResult.KickReturn, 0, w.gained, { livePenalty: w.livePenalty }));
                }
            }
            return;
        }

        // ----- Punts (posteam = punting team)
        if (pt === 'punt') {
            if (kickPenaltyNegated()) return;
            const blocked = /is BLOCKED/.test(desc);
            const nextIdxK = nxt ? rows.indexOf(nxt) : -1;
            const sameHalfNext = !!nxt && !brokenBefore(nextIdxK);
            const recoveredByPunter = sameHalfNext && !blocked && nxt!.posteam === r.posteam; // a muff or a fumble on the return, recovered by the kicking team
            if (ours) {
                if (safety) { plays.push(base(r, PlayType.SpecialTeams, PlayResult.OffensiveSafety, start, 0, { down: 4 })); return; }
                if (oppTD) { plays.push(base(r, PlayType.SpecialTeams, PlayResult.OpponentScored, start, 0, { down: 4 })); return; }
                const w = withPenalty(1, take, take - start, false);
                const res = blocked ? PlayResult.PuntBlocked
                    : recoveredByPunter ? PlayResult.PuntMuffRecovered
                    : (/Touchback/i.test(desc) && !w.livePenalty) ? PlayResult.PuntTouchback : PlayResult.Punt;
                plays.push(base(r, PlayType.SpecialTeams, res, start, res === PlayResult.PuntTouchback ? 0 : w.gained, { down: 4, livePenalty: w.livePenalty }));
            } else {
                if (safety) { plays.push(base(r, PlayType.SpecialTeams, PlayResult.DefensiveSafety, start, 0, { down: 4 })); return; }
                if (usTD) { plays.push(base(r, PlayType.SpecialTeams, blocked ? PlayResult.BlockedPuntReturnTD : PlayResult.PuntReturnTD, start, 0, { down: 4 })); return; }
                const w = withPenalty(1, take, take - start, false);
                const fair = /fair catch/i.test(desc);
                const res = blocked && nxt?.posteam === us ? PlayResult.BlockedKickRecovery
                    : recoveredByPunter ? PlayResult.MuffedPuntLost
                    : fair ? PlayResult.PuntFairCatch : PlayResult.PuntReturn;
                plays.push(base(r, PlayType.SpecialTeams, res, start, w.gained, { down: 4, livePenalty: w.livePenalty }));
            }
            return;
        }

        // ----- Field goals
        if (pt === 'field_goal') {
            const good = r.field_goal_result === 'made';
            if (!good && kickPenaltyNegated()) return;
            const blocked = /is BLOCKED/.test(desc);
            if (ours) {
                if (oppTD) plays.push(base(r, PlayType.SpecialTeams, PlayResult.OpponentScored, start, 0, { down: n(r.down) }));
                else if (blocked) {
                    const w = withPenalty(1, take, take - start, false);
                    plays.push(base(r, PlayType.SpecialTeams, PlayResult.FieldGoalBlocked, start, w.gained, { down: n(r.down), livePenalty: w.livePenalty }));
                } else {
                    if (!good) note(r, 'missed field goal: the app gives the ball back at the line of scrimmage; NFL rules spot it at the kick spot (league rule)');
                    plays.push(base(r, PlayType.SpecialTeams, good ? PlayResult.FieldGoalGood : PlayResult.FieldGoalFailed, start, 0, { down: n(r.down) }));
                }
            } else if (good) {
                plays.push(base(r, PlayType.Defense, PlayResult.OpponentFieldGoalGood, start, 0, { down: undefined }));
            } else if (usTD) {
                plays.push(base(r, PlayType.SpecialTeams, PlayResult.BlockedFieldGoalReturnTD, start, 0, { down: n(r.down) }));
            } else if (blocked && nxt?.posteam === us) {
                const w = withPenalty(1, take, take - start, false);
                plays.push(base(r, PlayType.SpecialTeams, PlayResult.BlockedKickRecovery, start, w.gained, { down: undefined, livePenalty: w.livePenalty }));
            } else {
                note(r, 'opponent missed field goal: our ball at the line of scrimmage; NFL rules spot it at the kick spot (league rule)');
                plays.push(base(r, PlayType.Defense, PlayResult.OpponentFieldGoalMissed, start, 0, { down: undefined }));
            }
            return;
        }

        // ----- Extra points and two-point tries (no down)
        if (pt === 'extra_point') {
            const good = r.extra_point_result === 'good';
            if (ours) plays.push(base(r, PlayType.SpecialTeams, good ? PlayResult.PAT_1pt_ConversionGood : PlayResult.PAT_1pt_ConversionFailed, 97, 0));
            else plays.push(base(r, PlayType.Defense, good ? PlayResult.OpponentPAT1ptGood : PlayResult.OpponentPATFailed, 3, 0));
            return;
        }
        if (r.two_point_conv_result) {
            const good = r.two_point_conv_result === 'success';
            if (ours) plays.push(base(r, PlayType.Offense, pt === 'pass'
                ? (good ? PlayResult.TwoPointConversion_Pass_Good : PlayResult.TwoPointConversion_Pass_Failed)
                : (good ? PlayResult.TwoPointConversion_Run_Good : PlayResult.TwoPointConversion_Run_Failed), 97, 0));
            else plays.push(base(r, PlayType.Defense, good ? PlayResult.OpponentPAT2ptGood : PlayResult.OpponentPATFailed, 3, 0));
            return;
        }

        // ----- Scrimmage snaps: runs, passes, sacks, kneels, spikes
        const isPass = pt === 'pass';
        const incomplete = (isPass && /incomplete/i.test(desc) && !yes(r.interception)) || pt === 'qb_spike';
        const turnover = yes(r.interception) || yes(r.fumble_lost);
        // Real next spot: the next snap (a turnover starts the new team's possession there).
        const nextIdx = nxt ? rows.indexOf(nxt) : -1;
        const R = (nxt && !td && !safety && (turnover || !brokenBefore(nextIdx))) ? spotOf(nxt) : NaN;
        let extra: Partial<Play> = {};
        let gained = yds;
        const dir: 1 | -1 = ours ? 1 : -1;
        if (accepted && !autoFD && !turnover && !td && !safety && nxt && !brokenBefore(nextIdx) && !Number.isNaN(n(r.down))) {
            countsDown = (nxt.posteam === r.posteam && n(nxt.down) === n(r.down) + 1) || (n(r.down) === 4 && nxt.posteam !== r.posteam);
        }
        earnedFD = accepted && !autoFD && !turnover && !td && !safety && yes(r.first_down) && !!nxt && nxt.posteam === r.posteam && n(nxt.down) === 1 && !brokenBefore(nextIdx);
        const penalize = (naturalGained: number, tryBases: boolean) => {
            const w = withPenalty(dir, R, naturalGained, tryBases);
            if (w.livePenalty) extra = { ...extra, livePenalty: w.livePenalty };
            return w.gained;
        };

        let natural = yds;
        // A fumble (or aborted snap) the offense recovers: yards_gained is the gain to the fumble, the next snap shows where the
        // ball was recovered. The coach enters the real spot change.
        if (/FUMBLES|Aborted/.test(desc) && !turnover && !td && !safety && !accepted && !Number.isNaN(R) && nxt?.posteam === r.posteam && !Number.isNaN(start)) {
            natural = dir * (R - start);
            gained = natural;
            note(r, 'fumble or aborted snap recovered by the offense: the play yards are the real spot change (the data yards stop at the fumble)');
        }
        if (ours) {
            let res: PlayResult;
            if (safety) { res = PlayResult.OffensiveSafety; gained = 0; }
            else if (pt === 'qb_kneel') { res = PlayResult.KneelDown; gained = penalize(natural, true); }
            else if (yes(r.interception)) {
                if (oppTD) { res = PlayResult.InterceptionReturnTD_Opponent; gained = 0; }
                else { res = PlayResult.InterceptionThrown; gained = penalize(take - start, false); }
            }
            else if (yes(r.fumble_lost)) {
                if (oppTD) { res = PlayResult.FumbleReturnTD_Opponent; gained = 0; }
                else { res = PlayResult.FumbleLost; gained = penalize(take - start, false); }
            }
            else if (usTD) res = isPass ? PlayResult.PassTouchdown : PlayResult.RunTouchdown;
            else if (yes(r.sack)) { res = PlayResult.SackTaken; gained = penalize(natural, true); }
            else if (incomplete) { res = PlayResult.PassIncomplete; gained = penalize(natural, true); }
            else { res = isPass ? PlayResult.PassCompleted : PlayResult.Run; gained = penalize(natural, true); }
            plays.push(base(r, PlayType.Offense, res, start, gained, extra));
        } else {
            let res: PlayResult;
            if (safety) { res = PlayResult.DefensiveSafety; gained = 0; }
            else if (pt === 'qb_kneel') { res = PlayResult.DefenseTackle; gained = penalize(natural, true); }
            else if (yes(r.interception)) {
                if (usTD) { res = PlayResult.InterceptionReturnTD; gained = 0; }
                else { res = PlayResult.Interception; gained = penalize(start - take, false); }
            }
            else if (yes(r.fumble_lost)) {
                if (usTD) { res = PlayResult.FumbleReturnTD; gained = 0; }
                else { res = PlayResult.FumbleRecovery; gained = penalize(start - take, false); }
            }
            else if (td) res = isPass ? PlayResult.OpponentTouchdownPass : PlayResult.OpponentTouchdownRun;
            else if (yes(r.sack)) { res = PlayResult.DefenseSack; gained = penalize(natural, true); }
            else if (incomplete) { res = PlayResult.DefensePassDefended; gained = penalize(natural, true); }
            else { res = PlayResult.DefenseTackle; gained = penalize(natural, true); }
            plays.push(base(r, PlayType.Defense, res, start, gained, extra));
        }
    });

    // Score from the app's own rule table (plus manual adjustments).
    const score = { us: 0, opponent: 0 };
    plays.forEach(p => {
        if (isManualAdjustment(p)) { score.us += p.manualOurScoreAdjustment || 0; score.opponent += p.manualOpponentScoreAdjustment || 0; return; }
        const rule = getFootballRule(p.playResult || '');
        score.us += rule.score.us; score.opponent += rule.score.opponent;
    });
    const stats = computeTeamStats(plays, calculateDrives(plays, { skipManual: true }));
    return { plays, notes, checked, mismatches, score, stats };
}

export interface RealTeamFacts { firstDowns: number; thirdConv: number; thirdAtt: number; fourthConv: number; fourthAtt: number; turnovers: number }

/** The real numbers for the same game, from the same rows (regulation only): score at the end of Q4 and team facts. */
export function realFacts(rows: PbpRow[], us: string): { score: { us: number; opponent: number }; ours: RealTeamFacts; theirs: RealTeamFacts } {
    const home = rows[0]?.home_team;
    let hs = 0, as = 0;
    for (const r of rows) {
        if (n(r.qtr) >= 5) continue;
        hs = Math.max(hs, n(r.total_home_score) || 0); as = Math.max(as, n(r.total_away_score) || 0);
    }
    const empty = (): RealTeamFacts => ({ firstDowns: 0, thirdConv: 0, thirdAtt: 0, fourthConv: 0, fourthAtt: 0, turnovers: 0 });
    const ours = empty(), theirs = empty();
    for (const r of rows) {
        if (n(r.qtr) >= 5 || !r.posteam) continue;
        const pt = r.play_type || '';
        const t = r.posteam === us ? ours : theirs;
        const scrimmage = pt === 'run' || pt === 'pass' || pt === 'qb_kneel' || pt === 'qb_spike' || pt === 'no_play';
        if (scrimmage) {
            if (yes(r.first_down) || (yes(r.touchdown) && r.td_team === r.posteam && pt !== 'no_play')) t.firstDowns++;
            if (yes(r.third_down_converted)) { t.thirdConv++; t.thirdAtt++; }
            if (yes(r.third_down_failed)) t.thirdAtt++;
            if (yes(r.fourth_down_converted)) { t.fourthConv++; t.fourthAtt++; }
            if (yes(r.fourth_down_failed)) t.fourthAtt++;
        }
        if (pt === 'no_play') continue;
        if (pt === 'run' || pt === 'pass' || pt === 'qb_kneel' || pt === 'qb_spike') { if (yes(r.interception) || yes(r.fumble_lost)) t.turnovers++; }
        else if (pt === 'kickoff' && yes(r.fumble_lost)) t.turnovers++;
        else if (pt === 'punt' && yes(r.fumble_lost)) (r.posteam === us ? theirs : ours).turnovers++;
    }
    void home;
    return { score: us === home ? { us: hs, opponent: as } : { us: as, opponent: hs }, ours, theirs };
}
