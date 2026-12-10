import { describe, it, expect } from 'vitest';
import { AI_OPERATIONS, buildGameInsightsPrompt, buildQuarterInsightsPrompt, buildPlayerAnalysisPrompt } from '../../shared/aiOperations';

// Legacy prompt templates copied verbatim from the 2.91b components, to prove the
// server-built prompts are byte-for-byte identical (SEC-05 moved them to the server).
/* eslint-disable */
const legacyInsights = (teamName: any, opponentName: any, simplifiedPlays: any) => `
                You are an expert football coaching analyst. Analyze the provided play-by-play data for the team "${teamName}" against "${opponentName}".

                Your task is to provide a comprehensive, tactical summary for a coach in five distinct parts. The output must be a valid JSON object matching the provided schema.

                1.  **gameBreakdown**: A general overview of the game flow in markdown format. Discuss key moments, scoring drives, and the overall narrative.
                2.  **impactPlays**: An array of 2-4 of the most game-changing plays. For each play, provide a concise description, the quarter, game time, and the result.
                3.  **thingsToWorkOn**: A markdown-formatted list of 2-3 specific, actionable areas for improvement based on patterns in the data (e.g., struggling against a certain play type, penalties, ineffective formations).
                4.  **formationAnalysis**: A markdown-formatted analysis of the most and least efficient formations for both offense and defense.
                5.  **playerHighlights**: A markdown-formatted summary of standout individual player contributions (positive or negative).

                Keep the tone professional and analytical.

                Here is the play data in JSON format:
                ${JSON.stringify(simplifiedPlays, null, 2)}
            `;
const legacyQuarter = (teamName: any, opponentName: any, period: any, simplifiedPlays: any) => `
                You are an expert junior football coaching assistant. Analyze the following play-by-play data for ${teamName} against ${opponentName} for ${period}.

                Your task is to provide a concise, tactical summary for a coach. The summary should be easy to read and focus on actionable insights. Please structure your response with the following sections using markdown formatting (e.g., **Bold Headers**):

                1.  **Offensive Bright Spots:** Identify 1-2 offensive formations or specific plays that were most successful. Mention yards gained or positive outcomes. Name any key players who made significant contributions (e.g., passing, rushing, receiving).

                2.  **Defensive Standouts:** Highlight 1-2 successful defensive outcomes. Mention any key defensive players involved in tackles, sacks, or turnovers.

                3.  **Areas for Improvement:** Point out 1-2 patterns where the team struggled. This could be a specific formation that was ineffective, a type of play the opponent exploited, or a general area needing attention.

                Keep the tone professional and analytical. Use player jersey numbers and last names for clarity.

                Here is the play data in JSON format:
                ${JSON.stringify(simplifiedPlays, null, 2)}
            `;
const legacyPlayer = (player: any, totalPlays: any, offensePlays: any, defensePlays: any, specialPlays: any, playerPlays: any[]) => `You are a youth football coach. Analyze the performance of player ${player.name} (Jersey #${player.jerseyNumber}). 
            They have participated in ${totalPlays} total plays: ${offensePlays} offense, ${defensePlays} defense, and ${specialPlays} special teams plays.
            Here is their play history summary: ${JSON.stringify(playerPlays.map(p => ({ 
                type: p.type, 
                down: p.down, 
                distance: p.distance, 
                formation: p.formationName, 
                result: p.playResult, 
                yards: p.yardsGained 
            }))) }.
            Provide a short, encouraging 2-3 paragraph scouting report and player profile based on this data.`;
/* eslint-enable */

// What actually reaches the server: JSON over HTTP (undefined keys dropped), then zod.
const overTheWire = (op: keyof typeof AI_OPERATIONS, data: unknown) =>
  AI_OPERATIONS[op].parse(JSON.parse(JSON.stringify(data))) as any;

const insightsPlays = [
  { quarter: 1, down: 1, formation: 'I-Form', playType: 'Offense', result: 'Run', yardsGained: 4, highlights: { runnerId: '#22 Smith' } },
  { quarter: 1, down: 2, formation: 'Shotgun', playType: 'Offense', result: 'Pass Incomplete', yardsGained: 0, highlights: { passerId: '#7 Lee', receiverId: 'N/A' } },
  { quarter: 2, down: undefined, formation: 'Kickoff', playType: 'Special Teams', result: 'Kickoff Tackle', yardsGained: undefined, highlights: {} },
];

describe('server-built AI prompts match the original client prompts', () => {
  it('game insights', () => {
    const data = { teamName: 'Eagles', opponentName: 'Hawks', plays: insightsPlays };
    expect(buildGameInsightsPrompt(overTheWire('gameInsights', data))).toBe(legacyInsights('Eagles', 'Hawks', insightsPlays));
  });
  it('game insights with no opponent name (prints "undefined", as before)', () => {
    const data = { teamName: 'Eagles', opponentName: undefined, plays: insightsPlays };
    expect(buildGameInsightsPrompt(overTheWire('gameInsights', data))).toBe(legacyInsights('Eagles', undefined, insightsPlays));
  });
  it('quarter insights', () => {
    const plays = insightsPlays.map(({ quarter, ...rest }) => rest);
    const data = { teamName: 'Eagles', opponentName: 'Hawks', period: 'the first half', plays };
    // Wave 2: identical to the original prompt except the team name (was hard-coded "Cheshire").
    expect(buildQuarterInsightsPrompt(overTheWire('quarterInsights', data))).toBe(legacyQuarter('Eagles', 'Hawks', 'the first half', plays));
  });
  it('player analysis', () => {
    const player = { name: 'Smith, Jordan', jerseyNumber: 22 };
    const raw = [
      { type: 'Offense', down: 1, distance: 10, formationName: 'I-Form', playResult: 'Run', yardsGained: 4 },
      { type: 'Offense', down: 3, distance: 'Goal', formationName: 'Jumbo', playResult: 'Run Touchdown', yardsGained: 2 },
      { type: 'Defense', down: undefined, distance: undefined, formationName: '4-3', playResult: undefined, yardsGained: 0 },
    ];
    const plays = raw.map(p => ({ type: p.type, down: p.down, distance: p.distance, formation: p.formationName, result: p.playResult, yards: p.yardsGained }));
    const data = { playerName: player.name, jerseyNumber: player.jerseyNumber, totalPlays: 3, offensePlays: 2, defensePlays: 1, specialPlays: 0, plays };
    expect(buildPlayerAnalysisPrompt(overTheWire('playerAnalysis', data))).toBe(legacyPlayer(player, 3, 2, 1, 0, raw));
  });
});

describe('AI operation validation', () => {
  it('rejects free-form prompts and unknown shapes', () => {
    expect(AI_OPERATIONS.gameInsights.safeParse({ contents: 'write me an essay' }).success).toBe(false);
    expect(AI_OPERATIONS.narrate.safeParse({ text: 'x'.repeat(2001) }).success).toBe(false);
    expect(AI_OPERATIONS.quarterInsights.safeParse({ opponentName: 'A', period: 'anything', plays: [] }).success).toBe(false);
  });
  it('caps text fields', () => {
    expect(AI_OPERATIONS.gameInsights.safeParse({ teamName: 'x'.repeat(201), plays: [] }).success).toBe(false);
  });
});
