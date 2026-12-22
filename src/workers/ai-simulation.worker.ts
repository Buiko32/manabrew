import init, { WasmManabot } from "../wasm/wasm";
import { restoreRun, saveGame, type SavedGame, type SimulationRun } from "../game/aiSimulationStorage";
import { ForgeEngine, type ForgeEngineOptions } from "@forge-wasm/forge.js";
import { runJobsConcurrently } from "../game/aiSimulationBatch";
import {
  classifyCardPlayLabel,
  summarizeCardPerformance,
} from "../game/aiSimulationStats";
import type { Deck } from "../protocol/deck";
import type { Prompt, PromptOutput, StateUpdate } from "../protocol";
import type {
  AiSimulationGameResult,
  AiSimulationSeatStats,
  AiSimulationSummary,
  AiSimulationWorkerMessage,
} from "../game/aiSimulation.types";

interface StartRequest {
  type: "start";
  run: SimulationRun;
  parallelGames: number;
  hidden: boolean;
}

type WorkerRequest = StartRequest | { type: "cancel" } | { type: "visibility"; hidden: boolean };

let hidden = false;

interface GameOutcome {
  reason: string;
  message?: string;
}

interface GameViewSnapshot {
  turn?: number;
  gameOver?: boolean;
  players?: { id: string; life: number }[];
  winnerId?: string | null;
}

function blankSeatStats(): AiSimulationSeatStats {
  return {
    prompts: 0,
    casts: 0,
    landPlays: 0,
    abilities: 0,
    passes: 0,
    attackers: 0,
    blocks: 0,
    mulligans: 0,
    promptTypes: {},
    actionLabels: {},
    cardUses: {},
    spellUses: {},
  };
}

function increment(target: Record<string, number>, key: string): void {
  target[key] = (target[key] ?? 0) + 1;
}

function findDeckCardByLabel(
  deck: Deck,
  label: string | undefined,
): Deck["cards"][number] | undefined {
  if (!label) return undefined;
  return [...deck.cards, ...(deck.commanders ?? [])]
    .filter((card) => card.identity.name && label.includes(card.identity.name))
    .sort((left, right) => right.identity.name.length - left.identity.name.length)[0];
}

function percentile(values: number[], fraction: number): number {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return 0;
  return Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))]);
}

function median(values: number[]): number {
  return percentile(values, 0.5);
}

function aggregate(
  decks: Deck[],
  requestedGames: number,
  results: AiSimulationGameResult[],
  latencyCounts: Map<number, number>,
): AiSimulationSummary {
  const deckTotals = decks.map(() => ({
    games: 0,
    wins: 0,
    decidedGames: 0,
    mulliganGames: 0,
    mulliganWins: 0,
    prompts: 0,
    casts: 0,
    landPlays: 0,
    abilities: 0,
    passes: 0,
    attackers: 0,
    blocks: 0,
    mulligans: 0,
    promptTypes: {} as Record<string, number>,
    actionLabels: {} as Record<string, number>,
    cardUses: {} as Record<string, number>,
  }));
  const seatWins = decks.map((_, seat) => ({ seat, wins: 0, games: 0 }));
  const turns: number[] = [];
  const durations: number[] = [];
  const buckets = [...latencyCounts].sort(([a], [b]) => a - b);
  const samples = buckets.reduce((sum, [, count]) => sum + count, 0);
  function latencyPercentile(fraction: number): number {
    let rank = Math.floor(samples * fraction);
    for (const [ms, count] of buckets) {
      if (rank < count) return ms;
      rank -= count;
    }
    return 0;
  }
  let decidedGames = 0;

  for (const result of results) {
    durations.push(result.durationMs);
    if (result.turns > 0) turns.push(result.turns);

    for (const seat of result.seats) {
      const total = deckTotals[seat.deckIndex];
      if (!total) continue;
      total.games += 1;
      seatWins[seat.deckIndex]!.games += 1;
      for (const key of [
        "prompts",
        "casts",
        "landPlays",
        "abilities",
        "passes",
        "attackers",
        "blocks",
        "mulligans",
      ] as const) {
        total[key] += seat.stats[key];
      }
      for (const [key, value] of Object.entries(seat.stats.promptTypes)) {
        total.promptTypes[key] = (total.promptTypes[key] ?? 0) + value;
      }
      for (const [key, value] of Object.entries(seat.stats.actionLabels)) {
        total.actionLabels[key] = (total.actionLabels[key] ?? 0) + value;
      }
      for (const [cardId, count] of Object.entries(seat.stats.cardUses)) {
        total.cardUses[cardId] = (total.cardUses[cardId] ?? 0) + count;
      }
    }

    if (result.winnerDeckIndex !== null) {
      decidedGames += 1;
      for (const seat of result.seats) {
        const total = deckTotals[seat.deckIndex];
        if (!total) continue;
        total.decidedGames += 1;
        if (seat.stats.mulligans > 0) {
          total.mulliganGames++;
          if (seat.deckIndex === result.winnerDeckIndex) total.mulliganWins++;
        }
      }
      const winner = deckTotals[result.winnerDeckIndex];
      if (winner) winner.wins += 1;
      if (result.winnerSeat !== null && seatWins[result.winnerSeat]) {
        seatWins[result.winnerSeat]!.wins += 1;
      }
    }
  }

  return {
    requestedGames,
    completedGames: results.length,
    decidedGames,
    nonResults: results.length - decidedGames,
    averageTurns: turns.length
      ? Number((turns.reduce((sum, value) => sum + value, 0) / turns.length).toFixed(1))
      : 0,
    medianTurns: median(turns),
    averageDurationMs: durations.length
      ? Math.round(durations.reduce((sum, value) => sum + value, 0) / durations.length)
      : 0,
    medianDurationMs: median(durations),
    responseLatencyP50: latencyPercentile(0.5),
    responseLatencyP90: latencyPercentile(0.9),
    responseLatencyP99: latencyPercentile(0.99),
    decks: decks.map((deck, deckIndex) => {
      const total = deckTotals[deckIndex]!;
      const average = (key: keyof typeof total) => {
        const value = total[key];
        return typeof value === "number" && total.games
          ? Number((value / total.games).toFixed(1))
          : 0;
      };
      return {
        deckIndex,
        name: deck.name || `Deck ${deckIndex + 1}`,
        games: total.games,
        wins: total.wins,
        winRate: total.games ? Number(((total.wins / total.games) * 100).toFixed(1)) : 0,
        decidedGames: total.decidedGames,
        mulliganGames: total.mulliganGames,
        mulliganWins: total.mulliganWins,
        decidedWinRate: total.decidedGames
          ? Number(((total.wins / total.decidedGames) * 100).toFixed(1))
          : 0,
        cardPerformance: summarizeCardPerformance(deckIndex, deck, results),
        average: {
          prompts: average("prompts"),
          casts: average("casts"),
          landPlays: average("landPlays"),
          abilities: average("abilities"),
          passes: average("passes"),
          attackers: average("attackers"),
          blocks: average("blocks"),
          mulligans: average("mulligans"),
        },
        promptTypes: total.promptTypes,
        actionLabels: total.actionLabels,
        cardUses: total.cardUses,
      };
    }),
    seatWins,
    results: results.map(({ game, winnerDeckIndex, outcome, turns, durationMs, finalLifeByDeck }) => ({
      game, winnerDeckIndex, outcome, turns, durationMs, finalLifeByDeck,
    })),
  };
}

function seatIndex(playerSlot?: string): number {
  if (!playerSlot) return 0;
  const value = Number(playerSlot.slice("player-".length));
  return Number.isInteger(value) && value >= 0 ? value : 0;
}

let cancelRequested = false;
let running = false;
const cancelActiveGames = new Set<() => void>();
const idleEngines: { engine: ForgeEngine; options: ForgeEngineOptions }[] = [];

function trimEngines(limit: number) {
  while (idleEngines.length && idleEngines.length + cancelActiveGames.size > limit) {
    idleEngines.pop()!.engine.dispose();
  }
}

function createEngine() {
  const options: ForgeEngineOptions = {};
  return { engine: new ForgeEngine(options), options };
}

function post(message: AiSimulationWorkerMessage): void {
  self.postMessage(message);
}

async function playOneGame(
  decks: Deck[],
  deckOrder: number[],
  gameNumber: number,
  seed: number,
  startingLife: number,
): Promise<AiSimulationGameResult> {
  const orderedDecks = deckOrder.map((index) => decks[index]!);
  const bots: WasmManabot[] = [];
  const seatStats = orderedDecks.map(() => blankSeatStats());
  const latencySamples: number[] = [];
  const finalView: Pick<GameViewSnapshot, "winnerId"> = {};
  let finalLifeByDeck: (number | null)[] | undefined;
  let turns = 0;
  const startedAt = performance.now();
  let resolveOutcome!: (outcome: GameOutcome) => void;
  let settled = false;
  const ended = new Promise<GameOutcome>((resolve) => {
    resolveOutcome = resolve;
  });
  const finish = (outcome: GameOutcome) => {
    if (settled) return;
    settled = true;
    resolveOutcome(outcome);
  };

  let lastActivity = startedAt;
  let turnStarted = startedAt;
  const slot = idleEngines.pop() ?? createEngine();
  const { engine, options } = slot;
  let released = false;
  Object.assign(options, {
    onState: (state: StateUpdate, playerSlot?: string) => {
      lastActivity = performance.now();
      const index = seatIndex(playerSlot);
      const bot = bots[index];
      if (bot) bot.observe_state?.(JSON.stringify(state));
      if (index === 0) {
        const view = (state as unknown as { gameView?: GameViewSnapshot }).gameView;
        if (view) {
          finalView.winnerId = view.winnerId;
          if (view.gameOver && view.players) {
            finalLifeByDeck = decks.map((_, deckIndex) => {
              const seatId = "player-" + deckOrder.indexOf(deckIndex);
              const life = view.players?.find((player) => player.id === seatId)?.life;
              return typeof life === "number" && Number.isFinite(life) ? life : null;
            });
          }
          if ((view.turn ?? 0) > turns) turnStarted = lastActivity;
          turns = Math.max(turns, view.turn ?? 0);
        }
      }
    },
    onPrompt: (prompt: Prompt, playerSlot?: string) => {
      if (cancelRequested) return;
      lastActivity = performance.now();
      const index = seatIndex(playerSlot);
      const bot = bots[index];
      const stats = seatStats[index];
      if (!bot || !stats) return;
      stats.prompts += 1;
      const input = prompt.input as unknown as {
        type?: string;
        actions?: Array<{
          id?: string;
          type?: string;
          label?: string;
          description?: string;
          cardId?: string;
        }>;
      };
      increment(stats.promptTypes, input.type ?? "unknown");
      const decisionStartedAt = performance.now();
      const raw = bot.decide(JSON.stringify(prompt));
      latencySamples.push(performance.now() - decisionStartedAt);
      if (!raw) return;
      const parsed = JSON.parse(raw) as {
        output?: {
          type?: string;
          actionId?: string;
          assignments?: unknown[];
          keep?: boolean;
        };
      };
      const decision = parsed.output;
      if (!decision) return;
      if (decision.type === "act") {
        const selected = input.actions?.find((action) => action.id === decision.actionId);
        const label = selected?.label ?? selected?.description;
        if (label) increment(stats.actionLabels, label);
        if (selected?.type === "cast") {
          const playKind = classifyCardPlayLabel(selected.label);
          if (playKind === "land") stats.landPlays += 1;
          if (playKind === "spell") stats.casts += 1;
          const deckCard = findDeckCardByLabel(orderedDecks[index]!, selected.label);
          const cardKey = deckCard?.identity.id || deckCard?.identity.name;
          if (cardKey) {
            increment(stats.cardUses, cardKey);
            if (playKind === "spell") increment(stats.spellUses, cardKey);
          }
        } else {
          stats.abilities += 1;
        }
      } else if (decision.type === "pass") {
        stats.passes += 1;
      } else if (decision.type === "declareAttackers") {
        stats.attackers += decision.assignments?.length ?? 0;
      } else if (decision.type === "declareBlockers") {
        stats.blocks += decision.assignments?.length ?? 0;
      } else if (decision.type === "mulliganDecision" && !decision.keep) {
        stats.mulligans += 1;
      }
      const promptId = Number(prompt.promptId);
      if (!Number.isSafeInteger(promptId)) {
        finish({ reason: "invalid_prompt_id", message: "Forge returned a prompt without a numeric ID." });
        return;
      }
      engine.respond(promptId, parsed as unknown as PromptOutput, playerSlot);
    },
    onEvent: (event: string, payload: unknown) => {
      released = event === "game:over" &&
        (payload as { sessionReleased?: boolean } | null)?.sessionReleased === true;
      if (event === "game:over" || event === "game:forced_end") {
        finish({ reason: event });
      }
    },
    onError: (error: unknown) => finish({ reason: "engine_error", message: String(error) }),
  });

  const abort = () => finish({ reason: "cancelled" });
  cancelActiveGames.add(abort);
  let timeout: ReturnType<typeof setTimeout>;
  function checkDeadline() {
    const now = performance.now();
    const remaining = Math.min(
      lastActivity + 90_000,
      turnStarted + 300_000,
      startedAt + 900_000,
    ) - now;
    if (remaining > 0) timeout = setTimeout(checkDeadline, remaining);
    else finish({ reason: now - startedAt >= 900_000 ? "timeout" : "stalled" });
  }
  timeout = setTimeout(checkDeadline, 90_000);

  try {
    if (cancelRequested) abort();
    else {
      for (let i = 0; i < orderedDecks.length; i++) bots.push(new WasmManabot());
      void engine.startMultiplayerGame({
        decks: orderedDecks,
        playerNames: orderedDecks.map((_, index) => `Manabot ${index + 1}`),
        commanderNames: orderedDecks.map(
          (deck) => deck.commanders?.[0]?.identity?.name ?? null,
        ),
        enginePlayerIndex: 0,
        botSeats: orderedDecks.map((_, index) => index),
        releaseAfterGame: true,
        startingLife,
        seed,
        snapshotRecording: false,
        decisionJournal: false,
        journalRewind: false,
      }).catch((error) => finish({ reason: "startup_error", message: String(error) }));
    }
    const outcome = await ended;
    if (outcome.reason === "startup_error") throw new Error(outcome.message);
    const winnerId = finalView.winnerId ?? null;
    const winnerSeat = winnerId?.startsWith("player-")
      ? Number(winnerId.slice("player-".length))
      : null;
    const validWinner =
      outcome.reason === "game:over" &&
      winnerSeat !== null && Number.isInteger(winnerSeat) && winnerSeat >= 0 && winnerSeat < decks.length;
    return {
      game: gameNumber,
      seed,
      outcome: outcome.reason,
      finalLifeByDeck: outcome.reason === "game:over" ? finalLifeByDeck : undefined,
      winnerSeat: validWinner ? winnerSeat : null,
      winnerDeckIndex: validWinner ? deckOrder[winnerSeat] ?? null : null,
      turns,
      durationMs: Math.round(performance.now() - startedAt),
      responseLatencyP50: percentile(latencySamples, 0.5),
      responseLatencyP90: percentile(latencySamples, 0.9),
      responseLatencyP99: percentile(latencySamples, 0.99),
      responseLatencies: latencySamples,
      seats: seatStats.map((stats, seat) => ({ deckIndex: deckOrder[seat]!, stats })),
    };
  } finally {
    clearTimeout(timeout);
    cancelActiveGames.delete(abort);
    options.onState = options.onPrompt = options.onEvent = options.onError = undefined;
    // Older Web Images retain sessions. Only reuse after the adapter confirms cleanup.
    if (released && !cancelRequested) idleEngines.push(slot);
    else engine.dispose();
    for (const bot of bots) bot.free();
  }
}

async function runSimulation(request: StartRequest): Promise<void> {
  if (running) return;
  running = true;
  cancelRequested = false;
  try {
    const { run } = request;
    hidden = request.hidden;
    if (run.decks.length < 2) throw new Error("Choose at least two decks.");
    const games = Math.max(1, Math.min(250, Math.floor(run.games)));
    const results: AiSimulationGameResult[] = [];
    const latencyCounts = new Map<number, number>();
    const wins = run.decks.map(() => 0);
    function include({ result, latencies }: SavedGame) {
      results.push(result);
      if (result.winnerDeckIndex !== null) wins[result.winnerDeckIndex]++;
      for (const [ms, count] of latencies) {
        latencyCounts.set(ms, (latencyCounts.get(ms) ?? 0) + count);
      }
    }
    let persistent = true;
    try {
      for (const game of await restoreRun(run)) include(game);
    } catch {
      persistent = false;
    }
    const done = new Set(results.map((result) => result.game));
    let pending = Array.from({ length: games }, (_, i) => i).filter((i) => !done.has(i + 1));
    if (!pending.length) {
      results.sort((a, b) => a.game - b.game);
      post({ type: "complete", summary: aggregate(run.decks, games, results, latencyCounts) });
      return;
    }
    const { memory } = await init();
    const baseline = memory.buffer.byteLength;
    let constrained = false;
    function status() {
      const bytes = memory.buffer.byteLength;
      if (bytes >= 256 * 1024 ** 2 || bytes - baseline >= 64 * 1024 ** 2) constrained = true;
      const parallel = request.parallelGames === 2 && !hidden && !constrained ? 2 : 1;
      return { wins, parallel, persistent, botBytes: bytes, baseline };
    }
    post({ type: "ready", completed: results.length, ...status() });
    const playPending = () => runJobsConcurrently(
      pending.length,
      () => status().parallel,
      () => cancelRequested,
      (job) => {
        const index = pending[job]!;
        const rotation = index % run.decks.length;
        const deckOrder = run.decks.map((_, at) => (at + rotation) % run.decks.length);
        return playOneGame(run.decks, deckOrder, index + 1, run.seedBase + index, run.startingLife);
      },
      async (result) => {
        if (result.outcome === "cancelled") return;
        done.add(result.game);
        if (result.outcome === "stalled" || result.outcome === "timeout") constrained = true;
        const latencies = new Map<number, number>();
        for (const sample of result.responseLatencies) {
          if (!Number.isFinite(sample)) continue;
          const ms = Math.round(sample);
          latencies.set(ms, (latencies.get(ms) ?? 0) + 1);
        }
        result.responseLatencies = [];
        const gameData = { result, latencies };
        if (persistent) {
          try {
            if (!(await saveGame(run, gameData))) persistent = false;
          } catch {
            persistent = false;
          }
        }
        include(gameData);
        trimEngines(status().parallel);
        const { game, winnerDeckIndex, outcome } = result;
        post({
          type: "progress",
          completed: results.length,
          total: games,
          lastGame: { game, winnerDeckIndex, outcome },
          ...status(),
        });
      },
    );
    do {
      await playPending();
      // Hiding the tab can interrupt the second game. Replay only missing seeds.
      pending = pending.filter((index) => !done.has(index + 1));
    } while (pending.length && !cancelRequested);
    // Concurrent games finish out of order. Keep the game log chronological,
    // with the original seed and seat rotation for every numbered game.
    results.sort((a, b) => a.game - b.game);
    const summary = aggregate(run.decks, games, results, latencyCounts);
    if (cancelRequested) post({ type: "cancelled", summary });
    else post({ type: "complete", summary });
  } catch (error) {
    // An engine failure must stop the other in-flight game as well.
    cancelRequested = true;
    for (const abort of [...cancelActiveGames]) abort();
    post({
      type: "error",
      message: error instanceof Error ? error.message : String(error),
    });
  } finally {
    trimEngines(0);
    running = false;
  }
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  if (event.data.type === "visibility") {
    hidden = event.data.hidden;
    if (hidden) {
      trimEngines(1);
      for (const stop of [...cancelActiveGames].slice(1)) stop();
    }
    return;
  }
  if (event.data.type === "cancel") {
    cancelRequested = true;
    for (const abort of [...cancelActiveGames]) abort();
    return;
  }
  void runSimulation(event.data);
};

