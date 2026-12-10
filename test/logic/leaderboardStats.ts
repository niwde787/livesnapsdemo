// Leaderboard and awards aggregation (Wave 2, LOG-22). Pure, unit tested.
import { Play, Player, PlayResult, PlayType } from '../types';
import { OUR_TURNOVER_RESULTS, OPPONENT_TURNOVER_RESULTS } from './teamStats';

export interface GlobalPlayerStat {
    playerId: string;
    playerName: string;
    teamName: string;
    teamId: string;
    ageGroup: string;
    position: string;
    totalSnaps: number;
    passingYards: number;
    rushingYards: number;
    receivingYards: number;
    tackles: number;
    sacks: number;
    interceptions: number;
    kickReturnYards: number;
    puntReturnYards: number;
    fieldGoalsMade: number;
}

export interface TeamStat {
    teamId: string;
    teamName: string;
    gamesPlayed: number;
    offensiveYards: number;
    defensiveYardsAllowed: number;
    tackles: number;
    sacks: number;
    interceptions: number;
    turnoversCommitted: number;
    turnoversForced: number;
    penalties: number;
    penaltyYards: number;
}

const COMPLETED_PASS = new Set<string>([PlayResult.PassCompleted, PlayResult.PassCompletedOutOfBounds, PlayResult.PassTouchdown]);
const KICK_RETURNS = new Set<string>([PlayResult.KickReturn, PlayResult.KickReturnOutOfBounds, PlayResult.KickReturnTD]);
const PUNT_RETURNS = new Set<string>([PlayResult.PuntReturn, PlayResult.PuntReturnOutOfBounds, PlayResult.PuntReturnTD]);
const PENALTY_RESULTS = new Set<string>([PlayResult.PenaltyAccepted, PlayResult.PenaltyDeclined, PlayResult.PenaltyOffsetting]);

/**
 * The team's players: the profile roster plus anyone found in any week (the "latest week"
 * pick used a `date` field week docs don't have, so it returned an arbitrary week and players
 * missing from it lost all their stats).
 */
const teamRoster = (team: any): Map<string, Player> => {
    const roster = new Map<string, Player>();
    (team.weeks || []).forEach((week: any) => (week.players || []).forEach((p: Player) => roster.set(p.id, p)));
    (team.roster || []).forEach((p: Player) => roster.set(p.id, p)); // profile roster wins
    return roster;
};

export const processPlayerData = (rawData: any[]): GlobalPlayerStat[] => {
    const playerStatsMap = new Map<string, GlobalPlayerStat>();

    rawData.forEach(team => {
        const teamPlayers = teamRoster(team);

        (team.weeks || []).forEach((week: any) => {
            (week.playHistory || []).forEach((play: Play & { playerIds: string[] }) => {
                (play.playerIds || []).forEach((playerId: string) => {
                    const playerInfo = teamPlayers.get(playerId);
                    if (!playerInfo) return;

                    const mapKey = `${team.userId}-${playerId}`;
                    if (!playerStatsMap.has(mapKey)) {
                        playerStatsMap.set(mapKey, {
                            playerId, playerName: playerInfo.name, teamName: team.teamName, teamId: team.userId, ageGroup: team.ageGroup || 'N/A',
                            position: playerInfo.position || '',
                            totalSnaps: 0, passingYards: 0, rushingYards: 0, receivingYards: 0, tackles: 0, sacks: 0, interceptions: 0,
                            kickReturnYards: 0, puntReturnYards: 0, fieldGoalsMade: 0,
                        });
                    }
                    const pStats = playerStatsMap.get(mapKey)!;
                    pStats.totalSnaps++;

                    const result = play.playResult || '';
                    if (play.highlights) {
                        // Passing/receiving yards only on completions (an interception's "yards" are the return). LOG-22
                        if (COMPLETED_PASS.has(result)) {
                            if (play.highlights.passerId === playerId) pStats.passingYards += play.yardsGained || 0;
                            if (play.highlights.receiverId === playerId) pStats.receivingYards += play.yardsGained || 0;
                        }
                        if (play.highlights.runnerId === playerId && !PENALTY_RESULTS.has(result)) pStats.rushingYards += play.yardsGained || 0;
                        if (play.highlights.tacklerId === playerId) pStats.tackles++;
                        if (play.highlights.interceptorId === playerId) pStats.interceptions++;
                        if (play.highlights.returnerId === playerId) {
                            const returnYards = play.yardsGained || 0;
                            if (KICK_RETURNS.has(result)) pStats.kickReturnYards += returnYards;
                            if (PUNT_RETURNS.has(result)) pStats.puntReturnYards += returnYards;
                        }
                        if (play.highlights.kickerId === playerId && result === PlayResult.FieldGoalGood) {
                            pStats.fieldGoalsMade++;
                        }
                    }
                    if ((result === PlayResult.DefenseSack || result === PlayResult.SackTaken) && play.highlights?.tacklerId === playerId) pStats.sacks++;
                });
            });
        });
    });

    return Array.from(playerStatsMap.values());
};

export const processTeamData = (rawData: any[]): TeamStat[] => {
    const teamStatsMap = new Map<string, TeamStat>();
    rawData.forEach(team => {
        const teamStat: TeamStat = {
            teamId: team.userId,
            teamName: team.teamName,
            gamesPlayed: 0,
            offensiveYards: 0,
            defensiveYardsAllowed: 0,
            tackles: 0,
            sacks: 0,
            interceptions: 0,
            turnoversCommitted: 0,
            turnoversForced: 0,
            penalties: 0,
            penaltyYards: 0,
        };

        const weeksWithPlays = (team.weeks || []).filter((w: any) => w.playHistory && w.playHistory.length > 0);
        teamStat.gamesPlayed = weeksWithPlays.length;

        weeksWithPlays.forEach((week: any) => {
            (week.playHistory || []).forEach((play: Play & { playerIds: string[] }) => {
                const yards = play.yardsGained || 0;
                const result = play.playResult || '';
                const isPenalty = PENALTY_RESULTS.has(result);

                if (play.type === PlayType.Offense) {
                    if (!isPenalty) teamStat.offensiveYards += yards;
                } else if (play.type === PlayType.Defense) {
                    // Our own return yardage is not "allowed". LOG-22
                    if (!isPenalty && !OPPONENT_TURNOVER_RESULTS.has(result)) teamStat.defensiveYardsAllowed += yards;
                    if (result === PlayResult.DefenseSack || result === PlayResult.SackTaken) teamStat.sacks++;
                    if (result === PlayResult.DefenseTackle || result === PlayResult.DefenseTackleForLoss) teamStat.tackles++;
                }
                // Same turnover definitions as the game stats (a safety is not a takeaway). LOG-14
                if (OUR_TURNOVER_RESULTS.has(result)) teamStat.turnoversCommitted++;
                if (OPPONENT_TURNOVER_RESULTS.has(result)) {
                    teamStat.turnoversForced++;
                    if (result === PlayResult.Interception || result === PlayResult.InterceptionReturnTD) teamStat.interceptions++;
                }

                if (result === PlayResult.PenaltyAccepted && play.penaltyOn) {
                    const weCommitted = play.type === PlayType.Defense ? play.penaltyOn === 'defense' : play.penaltyOn === 'offense';
                    if (weCommitted) {
                        teamStat.penalties++;
                        teamStat.penaltyYards += Math.abs(yards);
                    }
                }
            });
        });
        teamStatsMap.set(team.userId, teamStat);
    });
    return Array.from(teamStatsMap.values());
};
