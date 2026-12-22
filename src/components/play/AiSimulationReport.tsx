import { useState } from "react";
import { ScryfallImg } from "@/components/ScryfallImg";
import { AiSimulationBreakdown } from "./AiSimulationBreakdown";
import { AiSimulationGameLog } from "./AiSimulationGameLog";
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

function Comparison({ summary, decks }: { summary: AiSimulationSummary; decks: Deck[] }) {
  const [index, setIndex] = useState(0);
  const deck = summary.decks[index];
  const [expanded, setExpanded] = useState(false);
  const cards = deck.cardPerformance;
  const source = decks[deck.deckIndex];
  const images = new Map([...source.cards, ...(source.commanders ?? [])].map(({ identity, uris }) =>
    [identity.id || identity.name, uris?.art_crop || uris?.small || uris?.normal] as const,
  ));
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
        Overall win rate · {percent(deck.wins, deck.decidedGames)}. Each group shows wins over decided games.
        The difference below each spell compares its win rate when cast with the deck average.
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
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              {images.get(card.cardId) && (
                <ScryfallImg
                  src={images.get(card.cardId)}
                  alt=""
                  loading="lazy"
                  className="h-10 w-14 rounded-md object-cover object-[50%_30%] sm:h-12 sm:w-16"
                  onError={(event) => { event.currentTarget.hidden = true; }}
                />
              )}
              <div className="min-w-0 flex-[1_1_6rem] break-words font-medium">
                {card.name}
                <p className="text-ui-meta font-normal tabular-nums text-muted-foreground">
                  {card.lift > 0 ? "+" : ""}{card.lift} pp vs deck
                </p>
              </div>
            </div>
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
      {summary && (
        <section className="space-y-3">
          <h3 className="font-semibold">At a glance</h3>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ["Decided games", decided + " / " + completed],
              ["Without a winner", summary.nonResults],
              ["Average turns", summary.averageTurns || "—"],
              ["Average game time", Math.round(summary.averageDurationMs / 1000) + " s"],
            ].map(([label, value]) => (
              <div key={label} className="rounded-xl border bg-card p-3">
                <dt className="text-ui-meta text-muted-foreground">{label}</dt>
                <dd className="mt-1 text-xl font-bold tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      <section className="space-y-3">
        <div>
          <h3 className="font-semibold">Deck standings</h3>
          <p className="break-words text-lg font-semibold">
            {!decided ? "No winner yet" : !lead ? "Tied for first" :
              (ranking[0].deck.name || "Deck " + (ranking[0].i + 1)) + " leads by " + lead + (lead === 1 ? " win" : " wins")}
          </p>
          <p className="text-ui-label text-muted-foreground">
            {decided} of {completed} games decided
            {completed > decided && " · " + (completed - decided) + " excluded from win rates"}
          </p>
        </div>
        <div className="grid gap-3 lg:grid-cols-2">
          {ranking.map(({ deck, i, count }) => {
            const cover = deck.commanders?.[0] ?? deck.cards[0];
            return (
              <div key={i} className="flex min-w-0 items-center gap-3 rounded-xl border bg-card p-4">
                {cover?.uris?.normal && (
                  <ScryfallImg src={cover.uris.normal} alt="" className="h-20 w-14 shrink-0 sm:h-28 sm:w-20 rounded-md object-cover" />
                )}
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex items-baseline justify-between gap-2 font-semibold">
                    <span className="min-w-0 break-words">{i + 1} · {deck.name || "Deck"}</span>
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
      {summary && completed > 0 && <AiSimulationBreakdown summary={summary} decks={decks} />}
      {summary && decided > 0 && <Comparison summary={summary} decks={decks} />}
      {summary && completed > 0 && <AiSimulationGameLog summary={summary} />}
    </div>
  );
}
