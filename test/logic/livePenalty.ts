// Form helpers for "Penalty on this play" (Wave 5, W5-03). Pure, unit tested; the two play modals share them.
import { Play, PlayType } from '../types';
import { calculateDrives } from '../utils';
import { computeNextPlayState, formatDownAndDistance, formatSpot, NextPlayState } from './fieldPosition';

export type LivePenalty = NonNullable<Play['livePenalty']>;

/** What the coach has typed so far. `team` stays null until they choose: it is required before Save. */
export interface LivePenaltyDraft {
    enabled: boolean;
    team: 'us' | 'opponent' | null;
    yards: string;
    /** null until the coach picks one: the default follows the team (opponent: end of play, us: previous spot). */
    enforcedFrom: LivePenalty['enforcedFrom'] | null;
    autoFirstDown: boolean;
    lossOfDown: boolean;
}

/** Live-penalty yards are a whole number from 1 to 99. */
export const LIVE_PENALTY_MIN_YARDS = 1;
export const LIVE_PENALTY_MAX_YARDS = 99;

export const emptyLivePenaltyDraft = (): LivePenaltyDraft => ({
    enabled: false, team: null, yards: '', enforcedFrom: null, autoFirstDown: false, lossOfDown: false,
});

export const draftFromLivePenalty = (lp?: LivePenalty): LivePenaltyDraft => lp
    ? { enabled: true, team: lp.team, yards: String(lp.yards), enforcedFrom: lp.enforcedFrom, autoFirstDown: !!lp.autoFirstDown, lossOfDown: !!lp.lossOfDown }
    : emptyLivePenaltyDraft();

/** Default "enforced from": the opponent's foul counts from the end of the play, ours from the previous spot. */
export const effectiveEnforcedFrom = (d: Pick<LivePenaltyDraft, 'team' | 'enforcedFrom'>): LivePenalty['enforcedFrom'] =>
    d.enforcedFrom ?? (d.team === 'us' ? 'previous_spot' : 'end_of_play');

/** Why the draft cannot be saved yet, or null when it is fine (or switched off). */
export const livePenaltyError = (d: LivePenaltyDraft): string | null => {
    if (!d.enabled) return null;
    if (!d.team) return 'Choose which team committed the penalty on this play.';
    const y = d.yards.trim();
    if (!/^\d+$/.test(y) || parseInt(y, 10) < LIVE_PENALTY_MIN_YARDS || parseInt(y, 10) > LIVE_PENALTY_MAX_YARDS) {
        return `Enter the penalty yards (a whole number from ${LIVE_PENALTY_MIN_YARDS} to ${LIVE_PENALTY_MAX_YARDS}) for the penalty on this play.`;
    }
    if (d.autoFirstDown && d.lossOfDown) return 'A penalty cannot be both an automatic first down and a loss of down. Untick one of them.';
    return null;
};

/** The value stored on the play, or undefined when the toggle is off. Call livePenaltyError first. */
export const draftToLivePenalty = (d: LivePenaltyDraft): LivePenalty | undefined => {
    if (!d.enabled || !d.team) return undefined;
    const yards = parseInt(d.yards, 10);
    if (!Number.isFinite(yards) || yards < LIVE_PENALTY_MIN_YARDS || yards > LIVE_PENALTY_MAX_YARDS) return undefined;
    const lp: LivePenalty = { team: d.team, yards, enforcedFrom: effectiveEnforcedFrom(d) };
    if (d.autoFirstDown) lp.autoFirstDown = true;
    if (d.lossOfDown) lp.lossOfDown = true;
    return lp;
};

/** The suggested state after the play, as it would be computed once saved. */
export const stateAfterPlay = (priorPlays: Play[], play: Play): NextPlayState => {
    const hist = [...priorPlays, play];
    const drives = calculateDrives(hist, { skipManual: true });
    const drive = drives[drives.length - 1];
    const isOurDrive = !drive || drive.team !== PlayType.Defense;
    return computeNextPlayState(play, drive?.plays.map(p => p.play), isOurDrive);
};

/** One line for the live preview under the penalty fields: the resulting spot and down & distance. */
export const livePenaltyPreview = (priorPlays: Play[], play: Play): string => {
    const s = stateAfterPlay(priorPlays, play);
    const ball = s.isOurDrive ? 'Our ball' : 'Their ball';
    return `${ball} at ${formatSpot(s.startYardLine)}, ${formatDownAndDistance(s.down, s.distance)}`;
};
