// Server-side AI operations for LiveSnaps (Wave 1 / SEC-05).
//
// The browser no longer sends prompts or model settings. It sends an operation name and
// the game data; the server validates the data and builds the prompt here. The prompt
// text is unchanged from the original components, so the AI output is the same.
// Wave 2: the quarter summary now names the coach's own team (it always said "Cheshire").
import { z } from 'zod';

const shortText = z.string().max(200);
const smallNumber = z.number().finite().min(-1000).max(100000);
const optionalNumber = smallNumber.nullable().optional();
const highlights = z.record(z.string().max(40), shortText)
  .refine(h => Object.keys(h).length <= 30, 'Too many highlights.');

// Key order matches the objects the components built before, so JSON.stringify output
// (and therefore the prompt) is byte-for-byte the same.
const insightsPlay = z.object({
  quarter: optionalNumber,
  down: optionalNumber,
  formation: shortText.nullable().optional(),
  playType: shortText.nullable().optional(),
  result: shortText.nullable().optional(),
  yardsGained: optionalNumber,
  highlights: highlights.optional(),
});

const quarterPlay = z.object({
  down: optionalNumber,
  formation: shortText.nullable().optional(),
  playType: shortText.nullable().optional(),
  result: shortText.nullable().optional(),
  yardsGained: optionalNumber,
  highlights: highlights.optional(),
});

const playerPlay = z.object({
  type: shortText.nullable().optional(),
  down: optionalNumber,
  distance: z.union([smallNumber, shortText]).nullable().optional(),
  formation: shortText.nullable().optional(),
  result: shortText.nullable().optional(),
  yards: optionalNumber,
});

export const AI_OPERATIONS = {
  gameInsights: z.object({
    teamName: shortText,
    opponentName: shortText.nullable().optional(),
    plays: z.array(insightsPlay).max(600),
  }),
  quarterInsights: z.object({
    teamName: shortText.optional(),
    opponentName: shortText.nullable().optional(),
    period: z.enum(['the first half', 'the game']),
    plays: z.array(quarterPlay).max(600),
  }),
  playerAnalysis: z.object({
    playerName: shortText,
    jerseyNumber: z.union([smallNumber, shortText]),
    totalPlays: smallNumber,
    offensePlays: smallNumber,
    defensePlays: smallNumber,
    specialPlays: smallNumber,
    plays: z.array(playerPlay).max(3000),
  }),
  narrate: z.object({
    text: z.string().min(1).max(2000),
  }),
} as const;

export type AiOperation = keyof typeof AI_OPERATIONS;
export type AiOperationData<K extends AiOperation> = z.infer<(typeof AI_OPERATIONS)[K]>;

/** Which operations are coach-only text analysis (narration is open to Gamecast viewers). */
export const TEXT_OPERATIONS: ReadonlySet<AiOperation> = new Set(['gameInsights', 'quarterInsights', 'playerAnalysis']);

export const GAME_INSIGHTS_SCHEMA = {
  type: "object",
  properties: {
    gameBreakdown: { type: "string" },
    impactPlays: {
      type: "array",
      items: {
        type: "object",
        properties: {
          playDescription: { type: "string" },
          quarter: { type: "number" },
          gameTime: { type: "string" },
          result: { type: "string" }
        }
      }
    },
    thingsToWorkOn: { type: "string" },
    formationAnalysis: { type: "string" },
    playerHighlights: { type: "string" }
  }
};

export const buildGameInsightsPrompt = (data: AiOperationData<'gameInsights'>) => `
                You are an expert football coaching analyst. Analyze the provided play-by-play data for the team "${data.teamName}" against "${data.opponentName}".

                Your task is to provide a comprehensive, tactical summary for a coach in five distinct parts. The output must be a valid JSON object matching the provided schema.

                1.  **gameBreakdown**: A general overview of the game flow in markdown format. Discuss key moments, scoring drives, and the overall narrative.
                2.  **impactPlays**: An array of 2-4 of the most game-changing plays. For each play, provide a concise description, the quarter, game time, and the result.
                3.  **thingsToWorkOn**: A markdown-formatted list of 2-3 specific, actionable areas for improvement based on patterns in the data (e.g., struggling against a certain play type, penalties, ineffective formations).
                4.  **formationAnalysis**: A markdown-formatted analysis of the most and least efficient formations for both offense and defense.
                5.  **playerHighlights**: A markdown-formatted summary of standout individual player contributions (positive or negative).

                Keep the tone professional and analytical.

                Here is the play data in JSON format:
                ${JSON.stringify(data.plays, null, 2)}
            `;

export const buildQuarterInsightsPrompt = (data: AiOperationData<'quarterInsights'>) => `
                You are an expert junior football coaching assistant. Analyze the following play-by-play data for ${data.teamName || 'our team'} against ${data.opponentName} for ${data.period}.

                Your task is to provide a concise, tactical summary for a coach. The summary should be easy to read and focus on actionable insights. Please structure your response with the following sections using markdown formatting (e.g., **Bold Headers**):

                1.  **Offensive Bright Spots:** Identify 1-2 offensive formations or specific plays that were most successful. Mention yards gained or positive outcomes. Name any key players who made significant contributions (e.g., passing, rushing, receiving).

                2.  **Defensive Standouts:** Highlight 1-2 successful defensive outcomes. Mention any key defensive players involved in tackles, sacks, or turnovers.

                3.  **Areas for Improvement:** Point out 1-2 patterns where the team struggled. This could be a specific formation that was ineffective, a type of play the opponent exploited, or a general area needing attention.

                Keep the tone professional and analytical. Use player jersey numbers and last names for clarity.

                Here is the play data in JSON format:
                ${JSON.stringify(data.plays, null, 2)}
            `;

export const buildPlayerAnalysisPrompt = (data: AiOperationData<'playerAnalysis'>) => `You are a youth football coach. Analyze the performance of player ${data.playerName} (Jersey #${data.jerseyNumber}). 
            They have participated in ${data.totalPlays} total plays: ${data.offensePlays} offense, ${data.defensePlays} defense, and ${data.specialPlays} special teams plays.
            Here is their play history summary: ${JSON.stringify(data.plays)}.
            Provide a short, encouraging 2-3 paragraph scouting report and player profile based on this data.`;
