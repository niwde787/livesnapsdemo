// Replays a real game, play by play, through the app's own football logic and compares every
// suggestion with what really happened. "Us" is one of the two teams; the other is the opponent.
// Coordinates follow the app: 0 = our goal line, 100 = the opponent's goal line.
import { Play, PlayResult, PlayType } from '../../types';
import { calculateDrives } from '../../utils';
import { computeNextPlayState, isManualAdjustment, NextPlayState, DEFAULT_NEXT_PLAY_STATE } from '../../logic/fieldPosition';
import { computeTeamStats } from '../../logic/teamStats';
import { getFootballRule } from '../../rules';

export interface PbpRow { [k: string]: string | null }

export interface Mismatch {
    index: number; qtr: string; time: string; desc: string;
    field: 'down' | 'distance' | 'spot' | 'possession';
    expected: string; got: string;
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
    const isScrimmage = (r: PbpRow) => !Number.isNaN(n(r.down)) && (r.play_type === 'run' || r.play_type === 'pass' || r.play_type === 'qb_kneel' || r.play_type === 'no_play' || r.play_type === 'punt' || r.play_type === 'field_goal');
    // Where the next possession really starts (the next snap with a down).
    const nextSnap = (i: number) => {
        for (let j = i + 1; j < rows.length; j++) if (isScrimmage(rows[j])) return rows[j];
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
                const push = (field: Mismatch['field'], expected: string, got: string) =>
                    mismatches.push({ index: i, qtr: r.qtr || '', time: r.time || '', desc: desc.slice(0, 160), field, expected, got });
                checked++;
                if (s.isOurDrive !== ours) push('possession', ours ? us : 'opponent', s.isOurDrive ? us : 'opponent');
                else {
                    if (s.down !== realDown) push('down', String(realDown), String(s.down));
                    if (String(s.distance) !== realDist) push('distance', realDist, String(s.distance));
                    if (Math.round(s.startYardLine) !== Math.round(realSpot)) push('spot', String(realSpot), String(s.startYardLine));
                }
            }
        }

        if (pt === '' ) return; // game start, quarter ends, two-minute warnings
        if (pt === 'no_play' && !yes(r.penalty)) return; // timeouts
        if (pt === 'no_play' && Number.isNaN(n(r.down))) { note(r, 'penalty on a kick or try (no down): its effect shows up in the next spot'); return; }

        const start = Number.isNaN(n(r.yardline_100)) ? NaN : spotOf(r);
        const yds = n(r.yards_gained) || 0;
        const type = ours ? PlayType.Offense : PlayType.Defense;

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
            const receiverIsUs = ours;
            const take = takeoverSpot(i);
            if (!receiverIsUs) {
                // We kick off from our 35.
                if (/Touchback/i.test(desc)) plays.push(base(r, PlayType.SpecialTeams, PlayResult.KickoffTouchback, 35, 0));
                else plays.push(base(r, PlayType.SpecialTeams, PlayResult.KickoffTackle, 35, take - 35));
            } else {
                // They kick to us. The app measures a return from our goal line.
                if (/Touchback/i.test(desc)) note(r, 'their kickoff touchback: no "touchback received" result, logged as Kick Return to our 25');
                plays.push(base(r, PlayType.SpecialTeams, PlayResult.KickReturn, 0, take));
            }
            return;
        }

        // ----- Punts (posteam = punting team)
        if (pt === 'punt') {
            const take = takeoverSpot(i);
            if (ours) {
                if (/Touchback/i.test(desc)) plays.push(base(r, PlayType.SpecialTeams, PlayResult.PuntTouchback, start, 0, { down: 4 }));
                else plays.push(base(r, PlayType.SpecialTeams, PlayResult.Punt, start, take - start, { down: 4 }));
            } else {
                const fair = /fair catch/i.test(desc);
                plays.push(base(r, PlayType.SpecialTeams, fair ? PlayResult.PuntFairCatch : PlayResult.PuntReturn, start, take - start, { down: 4 }));
            }
            return;
        }

        // ----- Field goals
        if (pt === 'field_goal') {
            const good = r.field_goal_result === 'made';
            if (ours) {
                if (!good) note(r, 'missed field goal: the app gives the ball back at the line of scrimmage; NFL rules spot it at the kick spot (league rule)');
                plays.push(base(r, PlayType.SpecialTeams, good ? PlayResult.FieldGoalGood : PlayResult.FieldGoalFailed, start, 0, { down: n(r.down) }));
            } else if (good) {
                note(r, 'opponent field goal: the app has no "Opponent Field Goal" result; logged as a manual +3 score change');
                plays.push(base(r, PlayType.Defense, PlayResult.ManualAdjustment, start, 0, { manualOpponentScoreAdjustment: 3, down: undefined }));
            } else {
                note(r, 'opponent missed field goal: no matching result in the app');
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

        // ----- Scrimmage snaps: runs, passes, sacks, kneels
        const isPass = pt === 'pass';
        const incomplete = isPass && /incomplete/i.test(desc) && !yes(r.interception);
        const td = yes(r.touchdown);
        let extra: Partial<Play> = {};
        let gained = yds;
        // A play that counts plus an accepted penalty: the app has one result per snap, so the
        // penalty yards are added to the play (the way a coach would keep the spot right).
        if (yes(r.penalty) && n(r.penalty_yards) > 0 && !/declined|offsetting/i.test(desc)) {
            const signed = r.penalty_team === r.posteam ? -n(r.penalty_yards) : n(r.penalty_yards);
            gained = yds + signed;
            if (yes(r.first_down_penalty)) extra.isAutoFirstDown = true;
            note(r, `play + accepted penalty (${signed > 0 ? '+' : ''}${signed}): one result per snap, so the penalty yards were added to the play`);
        }

        if (ours) {
            let res: PlayResult;
            if (pt === 'qb_kneel') res = PlayResult.KneelDown;
            else if (yes(r.interception)) { res = PlayResult.InterceptionThrown; gained = takeoverSpot(i) - start; }
            else if (yes(r.fumble_lost)) { res = PlayResult.FumbleLost; gained = takeoverSpot(i) - start; }
            else if (td && r.td_team === us) res = isPass ? PlayResult.PassTouchdown : PlayResult.RunTouchdown;
            else if (yes(r.sack)) res = PlayResult.SackTaken;
            else if (incomplete) res = PlayResult.PassIncomplete;
            else res = isPass ? PlayResult.PassCompleted : PlayResult.Run;
            plays.push(base(r, PlayType.Offense, res, start, gained, extra));
        } else {
            let res: PlayResult;
            if (pt === 'qb_kneel') { res = PlayResult.DefenseTackle; }
            else if (yes(r.interception)) { res = PlayResult.Interception; gained = start - takeoverSpot(i); }
            else if (yes(r.fumble_lost) && td && r.td_team === us) { res = PlayResult.FumbleReturnTD; }
            else if (yes(r.fumble_lost)) { res = PlayResult.FumbleRecovery; gained = start - takeoverSpot(i); }
            else if (td) res = isPass ? PlayResult.OpponentTouchdownPass : PlayResult.OpponentTouchdownRun;
            else if (yes(r.sack)) res = PlayResult.DefenseSack;
            else if (incomplete) res = PlayResult.DefensePassDefended;
            else res = PlayResult.DefenseTackle;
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
