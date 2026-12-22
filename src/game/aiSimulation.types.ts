export interface AiSimulationSeatStats {
  prompts: number;
  casts: number;
  landPlays: number;
  abilities: number;
  passes: number;
  attackers: number;
  blocks: number;
  mulligans: number;
  promptTypes: Record<string, number>;
  actionLabels: Record<string, number>;
  /** Counts of card cast/play actions, keyed by identity ID. */
  cardUses: Record<string, number>;
  /** Nonland spell cast counts keyed by card ID, for per-game card rates. */
  spellUses: Record<string, number>;
}

export interface AiSimulationGameResult {
  game: number;
  seed: number;
  outcome: string;
  winnerSeat: number | null;
  finalLifeByDeck?: (number | null)[];
  winnerDeckIndex: number | null;
  turns: number;
  durationMs: number;
  responseLatencyP50: number;
  responseLatencyP90: number;
  responseLatencyP99: number;
  /** Raw decision durations used to calculate accurate aggregate percentiles. */
  responseLatencies: number[];
  seats: Array<{ deckIndex: number; stats: AiSimulationSeatStats }>;
}

export interface AiSimulationCardPerformance {
  cardId: string;
  name: string;
  gamesPlayed: number;
  wins: number;
  winRate: number;
  /** Percentage-point difference from the deck's decided-game win rate. */
  lift: number;
}

export interface AiSimulationDeckSummary {
  deckIndex: number;
  name: string;
  games: number;
  wins: number;
  winRate: number;
  decidedGames: number;
  decidedWinRate: number;
  mulliganGames: number;
  mulliganWins: number;
  cardPerformance: AiSimulationCardPerformance[];
  average: Omit<
    AiSimulationSeatStats,
    "promptTypes" | "actionLabels" | "cardUses" | "spellUses"
  >;
  promptTypes: Record<string, number>;
  actionLabels: Record<string, number>;
  cardUses: Record<string, number>;
}

export interface AiSimulationSummary {
  requestedGames: number;
  completedGames: number;
  decidedGames: number;
  nonResults: number;
  averageTurns: number;
  medianTurns: number;
  averageDurationMs: number;
  medianDurationMs: number;
  responseLatencyP50: number;
  responseLatencyP90: number;
  responseLatencyP99: number;
  decks: AiSimulationDeckSummary[];
  seatWins: Array<{ seat: number; wins: number; games: number }>;
  results: Pick<AiSimulationGameResult, "game" | "winnerDeckIndex" | "outcome" | "turns" | "durationMs" | "finalLifeByDeck">[];
}

export interface SimulationStatus {
  wins: number[];
  parallel: number;
  persistent: boolean;
  botBytes: number;
  baseline: number;
  completed: number;
}

export type AiSimulationWorkerMessage =
  | ({ type: "ready" } & SimulationStatus)
  | (SimulationStatus & {
      type: "progress";
      total: number;
      lastGame: Pick<AiSimulationGameResult, "game" | "winnerDeckIndex" | "outcome">;
    })
  | { type: "complete"; summary: AiSimulationSummary }
  | { type: "cancelled"; summary: AiSimulationSummary }
  | { type: "error"; message: string };

