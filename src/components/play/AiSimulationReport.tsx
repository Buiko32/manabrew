import { useState } from "react";
import { ScryfallImg } from "@/components/ScryfallImg";
import { Button } from "@/components/ui/button";
import type { Deck } from "@/protocol/deck";
import type { AiSimulationSummary } from "@/game/aiSimulation.types";

function percent(wins: number, games: number) {
  return games ? Number(((100 * wins) / games).toFixed(1)) + "%" : "—";
}

// Wilson score interval for the observed share of decided games.
function interval(wins: number, n: number) {
  const z = 1.96;
  const p = wins / n;
  const center = wins + z ** 2 / 2;
  const margin = z * Math.sqrt(n * p * (1 - p) + z ** 2 / 4);
  const bound = (x: number) => Math.round((100 * x) / (n + z ** 2));
  return bound(center - margin) + "–" + bound(center + margin) + "%";
}

function RecordCell({ wins, games }: { wins: number; games: number }) {
  return (
    <div className="text-right tabular-nums">
      <strong>{percent(wins, games)}</strong>
      {games > 0 && <div className="text-ui-meta text-muted-foreground">{wins}/{games}</div>}
    </div>
  );
}

function Comparison({ summary }: { summary: AiSimulationSummary }) {
  const [index, setIndex] = useState(0);
  const deck = summary.decks[index];
  const [expanded, setExpanded] = useState(false);
  const cards = deck.cardPerformance;
  const row = "grid grid-cols-[minmax(0,1fr)_4.5rem_4.5rem] items-center gap-2 py-2 sm:grid-cols-[minmax(0,1fr)_7rem_7rem]";
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">Opening hands & spells</h3>
        <select
          aria-label="Deck to inspect"
          className="min-h-11 max-w-full rounded-lg border bg-background px-3 text-ui-label sm:max-w-[55%]"
          value={index}
          onChange={(event) => {
            setIndex(Number(event.target.value));
            setExpanded(false);
          }}
        >
          {summary.decks.map((item) => (
            <option key={item.deckIndex} value={item.deckIndex}>{item.deckIndex + 1} · {item.name}</option>
          ))}
        </select>
      </div>
      <p className="text-ui-label text-muted-foreground">
        Each group shows win rate and wins per decided game. A dash means no games in that group.
      </p>
      <div className="divide-y text-ui-label">
        <div className={row + " text-muted-foreground"}>
          <span>Opening hand</span><span className="text-right">Mulligan</span><span className="text-right">Kept first</span>
        </div>
        <div className={row}>
          <span>{deck.mulliganGames} of {deck.decidedGames} games with a mulligan</span>
          <RecordCell wins={deck.mulliganWins} games={deck.mulliganGames} />
          <RecordCell wins={deck.wins - deck.mulliganWins} games={deck.decidedGames - deck.mulliganGames} />
        </div>
      </div>
      <div className="divide-y text-ui-label">
        <div className={row + " text-muted-foreground"}>
          <span>Most frequent spells</span><span className="text-right">Cast</span><span className="text-right">Not cast</span>
        </div>
        {(expanded ? cards : cards.slice(0, 5)).map((card) => (
          <div className={row} key={card.cardId}>
            <span className="break-words font-medium">{card.name}</span>
            <RecordCell wins={card.wins} games={card.gamesPlayed} />
            <RecordCell wins={deck.wins - card.wins} games={deck.decidedGames - card.gamesPlayed} />
          </div>
        ))}
        {!cards.length && <p className="py-3">No spells recorded in decided games.</p>}
      </div>
      {cards.length > 5 && (
        <Button variant="outline" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? "Show fewer" : "Show all " + cards.length + " spells"}
        </Button>
      )}
      <p className="text-ui-meta text-muted-foreground">
        Each spell counts once per game. “Not cast” includes games where it was never drawn.
        A winning position can make a spell easier to cast, so these numbers alone cannot tell you what to cut.
      </p>
    </section>
  );
}

const outcomes: Record<string, string> = {
  stalled: "No progress",
  timeout: "Time limit",
  engine_error: "Engine error",
  invalid_prompt_id: "Invalid move request",
  "game:forced_end": "Forced end",
  "game:over": "No winner",
};

function GameLog({ summary }: { summary: AiSimulationSummary }) {
  const [onlyMissing, setOnlyMissing] = useState(false);
  return (
    <details className="border-t pt-4">
      <summary className="cursor-pointer font-semibold">Game log ({summary.completedGames})</summary>
      {summary.nonResults > 0 && (
        <label className="flex min-h-11 items-center gap-2 text-ui-label">
          <input type="checkbox" checked={onlyMissing} onChange={(event) => setOnlyMissing(event.target.checked)} />
          Only games without a winner ({summary.nonResults})
        </label>
      )}
      <ol className="mt-2 divide-y text-ui-label tabular-nums">
        {summary.results.filter((game) => !onlyMissing || game.winnerDeckIndex === null).map((game) => (
          <li key={game.game} className="flex items-center gap-3 py-2">
            <span className="w-10 shrink-0 text-muted-foreground">#{game.game}</span>
            <span className="min-w-0 flex-1 break-words">
              {game.winnerDeckIndex === null
                ? outcomes[game.outcome] ?? "No winner"
                : summary.decks[game.winnerDeckIndex].name + " won"}
            </span>
            <span>{game.turns} turns</span>
          </li>
        ))}
      </ol>
    </details>
  );
}

export function AiSimulationReport({ decks, wins, completed, summary }: {
  decks: Deck[];
  wins: number[];
  completed: number;
  summary: AiSimulationSummary | null;
}) {
  const decided = wins.reduce((sum, count) => sum + count, 0);
  const ranking = decks.map((deck, i) => ({ deck, i, count: wins[i] ?? 0 }))
    .sort((a, b) => b.count - a.count);
  const lead = ranking[0].count - ranking[1].count;
  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <div>
          <h3 className="break-words text-lg font-semibold">
            {!decided ? "No winner yet" : !lead ? "Tied for first" :
              (ranking[0].deck.name || "Deck " + (ranking[0].i + 1)) + " leads by " + lead + (lead === 1 ? " win" : " wins")}
          </h3>
          <p className="text-ui-label text-muted-foreground">
            {decided} of {completed} games decided
            {completed > decided && " · " + (completed - decided) + " excluded from win rates"}
          </p>
        </div>
        <div className="divide-y rounded-xl border bg-card px-3 sm:px-5">
          {ranking.map(({ deck, i, count }) => {
            const cover = deck.commanders?.[0] ?? deck.cards[0];
            return (
              <div key={i} className="flex items-center gap-3 py-4">
                {cover?.uris?.normal && (
                  <ScryfallImg src={cover.uris.normal} alt="" className="h-16 w-11 shrink-0 rounded-md object-cover" />
                )}
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex items-baseline justify-between gap-2 font-semibold">
                    <span className="break-words">{i + 1} · {deck.name || "Deck"}</span>
                    <span className="text-xl tabular-nums">{percent(count, decided)}</span>
                  </div>
                  <div aria-hidden className="h-2 overflow-hidden rounded-full bg-muted">
                    <div className="h-full rounded-full bg-primary" style={{ width: decided ? percent(count, decided) : 0 }} />
                  </div>
                  <div className="flex flex-wrap justify-between gap-x-2 text-ui-meta tabular-nums text-muted-foreground">
                    <span>{count} wins / {decided} decided</span>
                    {decided > 0 && <span>95% interval · {interval(count, decided)}</span>}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
        {decided > 0 && (
          <p className="text-ui-meta text-muted-foreground">
            A wider interval means more uncertainty about the win rate in this matchup. Deck numbers follow setup order.
          </p>
        )}
      </section>
      {summary && decided > 0 && <Comparison summary={summary} />}
      {summary && completed > 0 && <GameLog summary={summary} />}
    </div>
  );
}
