// Team stats for the game (Wave 2, LOG-14). Pure, unit tested.
import { Drive, Play, PlayResult, PlayType, TeamStats } from '../types';
import { parseGameTime } from '../utils';
import { activeLivePenalty, computeNextPlayState, isAcceptedPenalty, isManualAdjustment, isOffsettingPenalty, livePenaltyBase, livePenaltyYards, offenseYards, reachedLineToGain } from './fieldPosition';
import { getFootballRule } from '../rules';

const emptyStats = (): TeamStats => ({ firstDowns: 0, totalYards: 0, passingYards: 0, rushingYards: 0, turnovers: 0, penalties: 0, penaltyYards: 0, timeOfPossession: 0, thirdDownAttempts: 0, thirdDownConversions: 0, fourthDownAttempts: 0, fourthDownConversions: 0, patAttempts: 0, patConversions: 0 });

/** We lost the ball (our turnovers). */
export const OUR_TURNOVER_RESULTS = new Set<string>([
    PlayResult.InterceptionThrown, PlayResult.InterceptionReturnTD_Opponent,
    PlayResult.FumbleLost, PlayResult.FumbleReturnTD_Opponent, PlayResult.FumbleTouchback,
    PlayResult.MuffedPuntLost,
]);
/** They lost the ball (opponent turnovers = our takeaways). A safety is not a turnover. */
export const OPPONENT_TURNOVER_RESULTS = new Set<string>([
    PlayResult.Interception, PlayResult.InterceptionReturnTD,
    PlayResult.FumbleRecovery, PlayResult.FumbleReturnTD,
    PlayResult.BlockedKickRecovery,
    // We recovered their muff or fumble on a kick: a change of possession caused by their mistake. W5-06
    PlayResult.PuntMuffRecovered, PlayResult.KickoffFumbleRecovered,
]);

const OUR_PAT_GOOD = new Set<string>([
    PlayResult.PATGood, PlayResult.PAT_1pt_ConversionGood, PlayResult.PAT_2pt_KickGood,
    PlayResult.Pass1ptConversionGood, PlayResult.Run1ptConversionGood, PlayResult.PAT_1pt_Safety_Offense,
    PlayResult.TwoPointConversion_Pass_Good, PlayResult.TwoPointConversion_Run_Good,
]);
const OUR_PAT_FAILED = new Set<string>([
    PlayResult.PATFailed, PlayResult.PAT_Blocked, PlayResult.PAT_1pt_ConversionFailed, PlayResult.PAT_2pt_KickFailed,
    PlayResult.Pass1ptConversionFailed, PlayResult.Run1ptConversionFailed, PlayResult.PAT_2pt_Return_Opponent,
    PlayResult.TwoPointConversion_Pass_Failed, PlayResult.TwoPointConversion_Run_Failed,
]);
const OPP_PAT_GOOD = new Set<string>([PlayResult.OpponentPAT1ptGood, PlayResult.OpponentPAT2ptGood, PlayResult.OpponentPATGood_DEPRECATED]);
const OPP_PAT_FAILED = new Set<string>([PlayResult.OpponentPATFailed, PlayResult.PAT_2pt_Return_Defense]);

/**
 * A touchdown scored by the team that snapped the ball, read from the rules table (names vary:
 * "Opponent Scored", "Run Touchdown", ...). A pick-six or fumble return against them is not. R2-02
 */
const isTouchdownFor = (p: Play, isOurDrive: boolean) => {
    const rule = getFootballRule(p.playResult || '');
    return isOurDrive ? rule.score.us >= 6 : rule.score.opponent >= 6;
};
const isPenaltyResult = (p: Play) => isAcceptedPenalty(p) || isOffsettingPenalty(p) || p.playResult === PlayResult.PenaltyDeclined;
/** A play whose down a live penalty can replay: it keeps the ball (or is a turnover on downs, which the foul undoes). */
const isReplayableSituation = (p: Play) => {
    const s = getFootballRule(p.playResult || '').nextSituation;
    return s === 'keep' || s === 'turnover_on_downs';
};
const isTry = (p: Play) => /PAT|Conv\.|2pt|Conversion/.test(p.playResult || '');

/** Opponent field goals are kicks recorded on a Defense play: no snap, no downs, no yards. W5-04 */
const OPPONENT_KICK_RESULTS = new Set<string>([PlayResult.OpponentFieldGoalGood, PlayResult.OpponentFieldGoalMissed]);

/** A scrimmage snap of the team that has the ball (kicks and returns are not). W2-R-06 */
const isScrimmageSnap = (p: Play, isOurDrive: boolean) =>
    (isOurDrive ? p.type === PlayType.Offense : p.type === PlayType.Defense) && !isTry(p) && !OPPONENT_KICK_RESULTS.has(p.playResult || '');

/**
 * Did this scrimmage snap earn a first down? The same series logic as the down & distance display:
 * the next snap would be a new set of downs for the same team, or it was an automatic first down.
 * Every touchdown scored from scrimmage counts, goal to go included (the official statistics
 * convention, confirmed by replaying Super Bowl LVII: SIM-01). Kicks, returns and tries never count. (LOG-14, W2-R-06)
 */
export const earnedFirstDown = (drivePlays: Play[], index: number, isOurDrive: boolean): boolean => {
    const play = drivePlays[index];
    if (!isScrimmageSnap(play, isOurDrive)) return false;
    // A safety is the end of the drive, not a new set of downs: the free kick follows (W5-02 made its next situation a kickoff, which looks like "1st down" here).
    if (play.playResult === PlayResult.OffensiveSafety || play.playResult === PlayResult.DefensiveSafety) return false;
    if (play.isAutoFirstDown) return true;
    // A touchdown scored from scrimmage by the snapping team always counts as a first down, goal to
    // go included (NFL play-by-play data and the NCAA/high-school statistics rules). Returns of
    // turnovers and kicks are not snaps of the scoring team, so they never count. SIM-01
    if (isTouchdownFor(play, isOurDrive)) return true;
    // A play with a live penalty: a first down only when the series line is reached (or the foul gives
    // one). A replayed down is not a new set of downs, even though the spot changed. W5-03
    const live = activeLivePenalty(play);
    if (live && isReplayableSituation(play)) {
        return !!live.autoFirstDown || reachedLineToGain(drivePlays.slice(0, index + 1), isOurDrive);
    }
    const state = computeNextPlayState(play, drivePlays.slice(0, index + 1), isOurDrive);
    if (state.isOurDrive !== isOurDrive || state.down !== 1) return false;
    // A penalty on 1st down that is replayed (1st & 5, 1st & 20) is not a new set of downs.
    if (isPenaltyResult(play) && play.down === 1) return reachedLineToGain(drivePlays.slice(0, index + 1), isOurDrive);
    return true;
};

export const computeTeamStats = (playHistory: Play[], drives: Drive[]): { ourStats: TeamStats; opponentStats: TeamStats } => {
    const ours = emptyStats();
    const theirs = emptyStats();
    if (playHistory.length === 0) return { ourStats: ours, opponentStats: theirs };

    // Downs and first downs come from drives (manual score adjustments are not in drives).
    drives.forEach(drive => {
        const driveIsOurs = drive.team !== PlayType.Defense;
        const team = driveIsOurs ? ours : theirs;
        const plays = drive.plays.map(p => p.play);
        plays.forEach((play, i) => {
            // Only scrimmage snaps have downs (not tries, kicks or returns). Penalties replay the down.
            if (!isScrimmageSnap(play, driveIsOurs)) return;
            const converted = earnedFirstDown(plays, i, driveIsOurs);
            if (converted) team.firstDowns++;
            if (isPenaltyResult(play)) return;
            // A down replayed by a live penalty is not another attempt; the replay will be counted. W5-03
            const liveFoul = activeLivePenalty(play);
            if (liveFoul && !converted && !liveFoul.lossOfDown && isReplayableSituation(play)) return;
            const scored = isTouchdownFor(play, driveIsOurs);
            if (play.down === 3) { team.thirdDownAttempts++; if (converted || scored) team.thirdDownConversions++; }
            else if (play.down === 4) { team.fourthDownAttempts++; if (converted || scored) team.fourthDownConversions++; }
        });
    });

    playHistory.forEach((play, index) => {
        if (isManualAdjustment(play)) return;
        const yards = play.yardsGained ?? 0;
        const result = play.playResult || '';

        // "Previous spot" wipes the play out: its yards don't count for the offense. W5-03
        const wiped = livePenaltyBase(play) === 'previous_spot';

        if (play.type === PlayType.Offense) {
            // Penalty yardage is counted as penalty yards, not offense. LOG-14
            if (!isPenaltyResult(play) && !wiped) {
                ours.totalYards += yards;
                if (result.toLowerCase().includes('pass') && !result.toLowerCase().includes('interception')) ours.passingYards += yards;
                if (result.toLowerCase().includes('run')) ours.rushingYards += yards;
            }
        } else if (play.type === PlayType.Defense) {
            if (!isPenaltyResult(play) && !wiped && !OPPONENT_TURNOVER_RESULTS.has(result) && !OPPONENT_KICK_RESULTS.has(result)) theirs.totalYards += yards;
        }

        // Turnovers belong to the team that lost the ball (takeaways used to be added to ours).
        if (OUR_TURNOVER_RESULTS.has(result)) ours.turnovers++;
        if (OPPONENT_TURNOVER_RESULTS.has(result)) theirs.turnovers++;

        if (isAcceptedPenalty(play)) {
            // penaltyOn is relative to the snap: on our snaps "offense" is us; on theirs it's them.
            const weCommitted = (play.type === PlayType.Defense) ? play.penaltyOn === 'defense' : play.penaltyOn === 'offense';
            if (play.penaltyOn) {
                const team = weCommitted ? ours : theirs;
                team.penalties++;
                // Signed penalties count the ENFORCED distance (half the distance to the goal); legacy ones what was typed. W5-R
                team.penaltyYards += play.penaltySigned ? Math.abs(offenseYards(play, play.startYardLine)) : Math.abs(yards);
            }
        }

        // A penalty on a play that counts: one penalty for the team that committed it, with the ENFORCED yards. W5-03
        const live = activeLivePenalty(play);
        if (live) {
            const team = live.team === 'us' ? ours : theirs;
            team.penalties++;
            team.penaltyYards += livePenaltyYards(play);
        }

        // Time of possession (unchanged: time between this snap and the next one)
        if (index < playHistory.length - 1) {
            const nextPlay = playHistory[index + 1];
            const time1 = parseGameTime(play.gameTime); const time2 = parseGameTime(nextPlay.gameTime);
            const q1 = play.quarter || 1; const q2 = nextPlay.quarter || 1;
            let duration = 0;
            if (q1 === q2) duration = time1 - time2;
            else if (q2 > q1) duration = time1 + ((q2 - q1 - 1) * 600) + (600 - time2);
            if (duration > 0 && duration < 900) {
                if (play.type === PlayType.Offense || (play.type === PlayType.SpecialTeams && !result.includes('Kickoff'))) ours.timeOfPossession += duration;
                else theirs.timeOfPossession += duration;
            }
        }

        // PAT / conversion tries
        if (play.type !== PlayType.Defense) {
            if (OUR_PAT_GOOD.has(result)) { ours.patAttempts++; ours.patConversions++; }
            else if (OUR_PAT_FAILED.has(result)) ours.patAttempts++;
        } else {
            if (OPP_PAT_GOOD.has(result)) { theirs.patAttempts++; theirs.patConversions++; }
            else if (OPP_PAT_FAILED.has(result)) theirs.patAttempts++;
        }
    });

    return { ourStats: ours, opponentStats: theirs };
};
