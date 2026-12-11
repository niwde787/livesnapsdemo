import { PlayResult, PlayType } from './types';

export interface FootballRule {
    score: { us: number; opponent: number };
    driveEnds: boolean;
    // For next situation mapping:
    nextSituation: 'kickoff' | 'receive_kickoff' | 'pat' | 'defend_pat' | 'offense_1st_10_spot' | 'offense_1st_10_own_20' | 'offense_1st_10_own_25' | 'defense_1st_10_spot' | 'defense_1st_10_own_20' | 'defense_1st_10_own_25' | 'keep' | 'turnover_on_downs';
    nextTab: PlayType;
    clockStops: boolean;
}

export const PlayRules: Record<PlayResult | string, FootballRule> = {
    // Manual Edit
    [PlayResult.ManualAdjustment]: { score: { us: 0, opponent: 0 }, driveEnds: false, nextSituation: 'keep', nextTab: PlayType.Offense, clockStops: false },

    // Normal Plays (Offense)
    [PlayResult.Run]: { score: { us: 0, opponent: 0 }, driveEnds: false, nextSituation: 'keep', nextTab: PlayType.Offense, clockStops: false },
    [PlayResult.RunOutOfBounds]: { score: { us: 0, opponent: 0 }, driveEnds: false, nextSituation: 'keep', nextTab: PlayType.Offense, clockStops: true },
    [PlayResult.PassCompleted]: { score: { us: 0, opponent: 0 }, driveEnds: false, nextSituation: 'keep', nextTab: PlayType.Offense, clockStops: false },
    [PlayResult.PassCompletedOutOfBounds]: { score: { us: 0, opponent: 0 }, driveEnds: false, nextSituation: 'keep', nextTab: PlayType.Offense, clockStops: true },
    [PlayResult.PassIncomplete]: { score: { us: 0, opponent: 0 }, driveEnds: false, nextSituation: 'keep', nextTab: PlayType.Offense, clockStops: true },
    [PlayResult.KneelDown]: { score: { us: 0, opponent: 0 }, driveEnds: false, nextSituation: 'keep', nextTab: PlayType.Offense, clockStops: false },
    [PlayResult.FumbleRecoveredByOffense]: { score: { us: 0, opponent: 0 }, driveEnds: false, nextSituation: 'keep', nextTab: PlayType.Offense, clockStops: false },
    [PlayResult.FumbleOutOfBounds_Offense]: { score: { us: 0, opponent: 0 }, driveEnds: false, nextSituation: 'keep', nextTab: PlayType.Offense, clockStops: true },
    [PlayResult.SackTaken]: { score: { us: 0, opponent: 0 }, driveEnds: false, nextSituation: 'keep', nextTab: PlayType.Offense, clockStops: false },

    // Normal Plays (Defense)
    [PlayResult.DefenseTackle]: { score: { us: 0, opponent: 0 }, driveEnds: false, nextSituation: 'keep', nextTab: PlayType.Defense, clockStops: false },
    [PlayResult.DefenseTackleForLoss]: { score: { us: 0, opponent: 0 }, driveEnds: false, nextSituation: 'keep', nextTab: PlayType.Defense, clockStops: false },
    [PlayResult.DefenseSack]: { score: { us: 0, opponent: 0 }, driveEnds: false, nextSituation: 'keep', nextTab: PlayType.Defense, clockStops: false },
    [PlayResult.DefensePassDefended]: { score: { us: 0, opponent: 0 }, driveEnds: false, nextSituation: 'keep', nextTab: PlayType.Defense, clockStops: true },
    
    // Penalties
    [PlayResult.PenaltyAccepted]: { score: { us: 0, opponent: 0 }, driveEnds: false, nextSituation: 'keep', nextTab: PlayType.Offense, clockStops: true }, // We default nextTab Offense but usually standard rule logic doesn't override current tab for 'keep'
    [PlayResult.PenaltyDeclined]: { score: { us: 0, opponent: 0 }, driveEnds: false, nextSituation: 'keep', nextTab: PlayType.Offense, clockStops: true },
    [PlayResult.PenaltyOffsetting]: { score: { us: 0, opponent: 0 }, driveEnds: false, nextSituation: 'keep', nextTab: PlayType.Offense, clockStops: true },

    // Our TDs
    [PlayResult.RunTouchdown]: { score: { us: 6, opponent: 0 }, driveEnds: true, nextSituation: 'pat', nextTab: PlayType.SpecialTeams, clockStops: true },
    [PlayResult.PassTouchdown]: { score: { us: 6, opponent: 0 }, driveEnds: true, nextSituation: 'pat', nextTab: PlayType.SpecialTeams, clockStops: true },
    [PlayResult.InterceptionReturnTD]: { score: { us: 6, opponent: 0 }, driveEnds: true, nextSituation: 'pat', nextTab: PlayType.SpecialTeams, clockStops: true },
    [PlayResult.FumbleReturnTD]: { score: { us: 6, opponent: 0 }, driveEnds: true, nextSituation: 'pat', nextTab: PlayType.SpecialTeams, clockStops: true },
    [PlayResult.KickReturnTD]: { score: { us: 6, opponent: 0 }, driveEnds: true, nextSituation: 'pat', nextTab: PlayType.SpecialTeams, clockStops: true },
    [PlayResult.PuntReturnTD]: { score: { us: 6, opponent: 0 }, driveEnds: true, nextSituation: 'pat', nextTab: PlayType.SpecialTeams, clockStops: true },
    [PlayResult.BlockedPuntReturnTD]: { score: { us: 6, opponent: 0 }, driveEnds: true, nextSituation: 'pat', nextTab: PlayType.SpecialTeams, clockStops: true },
    [PlayResult.BlockedFieldGoalReturnTD]: { score: { us: 6, opponent: 0 }, driveEnds: true, nextSituation: 'pat', nextTab: PlayType.SpecialTeams, clockStops: true },
    [PlayResult.OffensiveFumbleRecoveryTD]: { score: { us: 6, opponent: 0 }, driveEnds: true, nextSituation: 'pat', nextTab: PlayType.SpecialTeams, clockStops: true },
    
    // Opponent TDs
    [PlayResult.OpponentTouchdownRun]: { score: { us: 0, opponent: 6 }, driveEnds: true, nextSituation: 'defend_pat', nextTab: PlayType.Defense, clockStops: true },
    [PlayResult.OpponentTouchdownPass]: { score: { us: 0, opponent: 6 }, driveEnds: true, nextSituation: 'defend_pat', nextTab: PlayType.Defense, clockStops: true },
    [PlayResult.InterceptionReturnTD_Opponent]: { score: { us: 0, opponent: 6 }, driveEnds: true, nextSituation: 'defend_pat', nextTab: PlayType.Defense, clockStops: true },
    [PlayResult.FumbleReturnTD_Opponent]: { score: { us: 0, opponent: 6 }, driveEnds: true, nextSituation: 'defend_pat', nextTab: PlayType.Defense, clockStops: true },
    [PlayResult.KickoffReturnTD_Opponent]: { score: { us: 0, opponent: 6 }, driveEnds: true, nextSituation: 'defend_pat', nextTab: PlayType.Defense, clockStops: true },
    [PlayResult.OpponentScored]: { score: { us: 0, opponent: 6 }, driveEnds: true, nextSituation: 'defend_pat', nextTab: PlayType.Defense, clockStops: true },

    // Post-TD Attempts
    [PlayResult.TwoPointConversion_Pass_Good]: { score: { us: 2, opponent: 0 }, driveEnds: true, nextSituation: 'kickoff', nextTab: PlayType.SpecialTeams, clockStops: true },
    [PlayResult.TwoPointConversion_Run_Good]: { score: { us: 2, opponent: 0 }, driveEnds: true, nextSituation: 'kickoff', nextTab: PlayType.SpecialTeams, clockStops: true },
    [PlayResult.TwoPointConversion_Pass_Failed]: { score: { us: 0, opponent: 0 }, driveEnds: true, nextSituation: 'kickoff', nextTab: PlayType.SpecialTeams, clockStops: true },
    [PlayResult.TwoPointConversion_Run_Failed]: { score: { us: 0, opponent: 0 }, driveEnds: true, nextSituation: 'kickoff', nextTab: PlayType.SpecialTeams, clockStops: true },
    
    [PlayResult.PAT_1pt_ConversionGood]: { score: { us: 1, opponent: 0 }, driveEnds: true, nextSituation: 'kickoff', nextTab: PlayType.SpecialTeams, clockStops: true },
    [PlayResult.PAT_1pt_ConversionFailed]: { score: { us: 0, opponent: 0 }, driveEnds: true, nextSituation: 'kickoff', nextTab: PlayType.SpecialTeams, clockStops: true },
    [PlayResult.PAT_1pt_Safety_Offense]: { score: { us: 1, opponent: 0 }, driveEnds: true, nextSituation: 'kickoff', nextTab: PlayType.SpecialTeams, clockStops: true },
    [PlayResult.PAT_2pt_KickGood]: { score: { us: 2, opponent: 0 }, driveEnds: true, nextSituation: 'kickoff', nextTab: PlayType.SpecialTeams, clockStops: true },
    [PlayResult.PAT_2pt_KickFailed]: { score: { us: 0, opponent: 0 }, driveEnds: true, nextSituation: 'kickoff', nextTab: PlayType.SpecialTeams, clockStops: true },
    // LOG-15: we returned THEIR try, so they still kick off to us (was 'kickoff').
    [PlayResult.PAT_2pt_Return_Defense]: { score: { us: 2, opponent: 0 }, driveEnds: true, nextSituation: 'receive_kickoff', nextTab: PlayType.SpecialTeams, clockStops: true },
    [PlayResult.PATGood]: { score: { us: 2, opponent: 0 }, driveEnds: true, nextSituation: 'kickoff', nextTab: PlayType.SpecialTeams, clockStops: true },
    [PlayResult.PATFailed]: { score: { us: 0, opponent: 0 }, driveEnds: true, nextSituation: 'kickoff', nextTab: PlayType.SpecialTeams, clockStops: true },
    [PlayResult.PAT_Blocked]: { score: { us: 0, opponent: 0 }, driveEnds: true, nextSituation: 'kickoff', nextTab: PlayType.SpecialTeams, clockStops: true },
    [PlayResult.Pass1ptConversionGood]: { score: { us: 1, opponent: 0 }, driveEnds: true, nextSituation: 'kickoff', nextTab: PlayType.SpecialTeams, clockStops: true },
    [PlayResult.Run1ptConversionGood]: { score: { us: 1, opponent: 0 }, driveEnds: true, nextSituation: 'kickoff', nextTab: PlayType.SpecialTeams, clockStops: true },
    [PlayResult.Pass1ptConversionFailed]: { score: { us: 0, opponent: 0 }, driveEnds: true, nextSituation: 'kickoff', nextTab: PlayType.SpecialTeams, clockStops: true },
    [PlayResult.Run1ptConversionFailed]: { score: { us: 0, opponent: 0 }, driveEnds: true, nextSituation: 'kickoff', nextTab: PlayType.SpecialTeams, clockStops: true },

    [PlayResult.OpponentPAT1ptGood]: { score: { us: 0, opponent: 1 }, driveEnds: true, nextSituation: 'receive_kickoff', nextTab: PlayType.SpecialTeams, clockStops: true },
    [PlayResult.OpponentPAT2ptGood]: { score: { us: 0, opponent: 2 }, driveEnds: true, nextSituation: 'receive_kickoff', nextTab: PlayType.SpecialTeams, clockStops: true },
    [PlayResult.OpponentPATFailed]: { score: { us: 0, opponent: 0 }, driveEnds: true, nextSituation: 'receive_kickoff', nextTab: PlayType.SpecialTeams, clockStops: true },
    // LOG-15: they returned OUR try, so we still kick off (was 'receive_kickoff').
    [PlayResult.PAT_2pt_Return_Opponent]: { score: { us: 0, opponent: 2 }, driveEnds: true, nextSituation: 'kickoff', nextTab: PlayType.SpecialTeams, clockStops: true },

    // FGs
    [PlayResult.FieldGoalGood]: { score: { us: 3, opponent: 0 }, driveEnds: true, nextSituation: 'kickoff', nextTab: PlayType.SpecialTeams, clockStops: true },
    [PlayResult.FieldGoalFailed]: { score: { us: 0, opponent: 0 }, driveEnds: true, nextSituation: 'defense_1st_10_spot', nextTab: PlayType.Defense, clockStops: true },
    // W5-04: the opponent's field goals. Good: they kick off to us. Missed: our ball at the spot (yards 0 = line of scrimmage).
    [PlayResult.OpponentFieldGoalGood]: { score: { us: 0, opponent: 3 }, driveEnds: true, nextSituation: 'receive_kickoff', nextTab: PlayType.SpecialTeams, clockStops: true },
    [PlayResult.OpponentFieldGoalMissed]: { score: { us: 0, opponent: 0 }, driveEnds: true, nextSituation: 'offense_1st_10_spot', nextTab: PlayType.Offense, clockStops: true },
    [PlayResult.FieldGoalBlocked]: { score: { us: 0, opponent: 0 }, driveEnds: true, nextSituation: 'defense_1st_10_spot', nextTab: PlayType.Defense, clockStops: true },

    // Safeties: the team that gave up the safety free-kicks from its own 20. W5-02
    [PlayResult.OffensiveSafety]: { score: { us: 0, opponent: 2 }, driveEnds: true, nextSituation: 'kickoff', nextTab: PlayType.SpecialTeams, clockStops: true },
    [PlayResult.DefensiveSafety]: { score: { us: 2, opponent: 0 }, driveEnds: true, nextSituation: 'receive_kickoff', nextTab: PlayType.SpecialTeams, clockStops: true },

    // Kickoffs
    [PlayResult.KickoffTackle]: { score: { us: 0, opponent: 0 }, driveEnds: true, nextSituation: 'defense_1st_10_spot', nextTab: PlayType.Defense, clockStops: false },
    [PlayResult.KickoffTouchback]: { score: { us: 0, opponent: 0 }, driveEnds: true, nextSituation: 'defense_1st_10_own_25', nextTab: PlayType.Defense, clockStops: true },
    [PlayResult.KickoffOutOfBounds]: { score: { us: 0, opponent: 0 }, driveEnds: true, nextSituation: 'defense_1st_10_spot', nextTab: PlayType.Defense, clockStops: true },
    
    // W5-05: we receive the kickoff and take a touchback at our 25 (mirror of our own KickoffTouchback).
    [PlayResult.KickoffTouchbackReceived]: { score: { us: 0, opponent: 0 }, driveEnds: true, nextSituation: 'offense_1st_10_own_25', nextTab: PlayType.Offense, clockStops: true },
    // W5-06: we recover their muff or fumble on a kick.
    [PlayResult.PuntMuffRecovered]: { score: { us: 0, opponent: 0 }, driveEnds: true, nextSituation: 'offense_1st_10_spot', nextTab: PlayType.Offense, clockStops: true },
    [PlayResult.KickoffFumbleRecovered]: { score: { us: 0, opponent: 0 }, driveEnds: true, nextSituation: 'offense_1st_10_spot', nextTab: PlayType.Offense, clockStops: true },
    [PlayResult.OnsideKickRecovered]: { score: { us: 0, opponent: 0 }, driveEnds: true, nextSituation: 'offense_1st_10_spot', nextTab: PlayType.Offense, clockStops: true },
    [PlayResult.OnsideKickLost]: { score: { us: 0, opponent: 0 }, driveEnds: true, nextSituation: 'defense_1st_10_spot', nextTab: PlayType.Defense, clockStops: true },
    
    // Returns
    [PlayResult.KickReturn]: { score: { us: 0, opponent: 0 }, driveEnds: true, nextSituation: 'offense_1st_10_spot', nextTab: PlayType.Offense, clockStops: false },
    [PlayResult.KickReturnOutOfBounds]: { score: { us: 0, opponent: 0 }, driveEnds: true, nextSituation: 'offense_1st_10_spot', nextTab: PlayType.Offense, clockStops: true },
    [PlayResult.PuntReturn]: { score: { us: 0, opponent: 0 }, driveEnds: true, nextSituation: 'offense_1st_10_spot', nextTab: PlayType.Offense, clockStops: false },
    [PlayResult.PuntReturnOutOfBounds]: { score: { us: 0, opponent: 0 }, driveEnds: true, nextSituation: 'offense_1st_10_spot', nextTab: PlayType.Offense, clockStops: true },
    [PlayResult.PuntFairCatch]: { score: { us: 0, opponent: 0 }, driveEnds: true, nextSituation: 'offense_1st_10_spot', nextTab: PlayType.Offense, clockStops: true },

    // Turnovers
    [PlayResult.InterceptionThrown]: { score: { us: 0, opponent: 0 }, driveEnds: true, nextSituation: 'defense_1st_10_spot', nextTab: PlayType.Defense, clockStops: true },
    [PlayResult.FumbleLost]: { score: { us: 0, opponent: 0 }, driveEnds: true, nextSituation: 'defense_1st_10_spot', nextTab: PlayType.Defense, clockStops: true },
    [PlayResult.FumbleTouchback]: { score: { us: 0, opponent: 0 }, driveEnds: true, nextSituation: 'defense_1st_10_own_20', nextTab: PlayType.Defense, clockStops: true },
    [PlayResult.TurnoverOnDowns]: { score: { us: 0, opponent: 0 }, driveEnds: true, nextSituation: 'turnover_on_downs', nextTab: PlayType.Defense, clockStops: true },
    [PlayResult.MuffedPuntLost]: { score: { us: 0, opponent: 0 }, driveEnds: true, nextSituation: 'defense_1st_10_spot', nextTab: PlayType.Defense, clockStops: true },
    
    // Takeaways
    [PlayResult.Interception]: { score: { us: 0, opponent: 0 }, driveEnds: true, nextSituation: 'offense_1st_10_spot', nextTab: PlayType.Offense, clockStops: true },
    [PlayResult.FumbleRecovery]: { score: { us: 0, opponent: 0 }, driveEnds: true, nextSituation: 'offense_1st_10_spot', nextTab: PlayType.Offense, clockStops: true },
    [PlayResult.BlockedKickRecovery]: { score: { us: 0, opponent: 0 }, driveEnds: true, nextSituation: 'offense_1st_10_spot', nextTab: PlayType.Offense, clockStops: true },

    // Punts
    [PlayResult.Punt]: { score: { us: 0, opponent: 0 }, driveEnds: true, nextSituation: 'defense_1st_10_spot', nextTab: PlayType.Defense, clockStops: false },
    [PlayResult.PuntTouchback]: { score: { us: 0, opponent: 0 }, driveEnds: true, nextSituation: 'defense_1st_10_own_20', nextTab: PlayType.Defense, clockStops: true },
    [PlayResult.PuntBlocked]: { score: { us: 0, opponent: 0 }, driveEnds: true, nextSituation: 'defense_1st_10_spot', nextTab: PlayType.Defense, clockStops: true },
}

export const getFootballRule = (playResult: PlayResult | string): FootballRule => {
    return PlayRules[playResult] || {
        score: { us: 0, opponent: 0 },
        driveEnds: false,
        nextSituation: 'keep',
        nextTab: PlayType.Offense,
        clockStops: false
    };
};
