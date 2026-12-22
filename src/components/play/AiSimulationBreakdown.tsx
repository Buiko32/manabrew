import { ScryfallImg } from "@/components/ScryfallImg";
import type { Deck } from "@/protocol/deck";
import type { AiSimulationDeckSummary, AiSimulationSummary } from "@/game/aiSimulation.types";

function DeckPlay({ deck, source }: { deck: AiSimulationDeckSummary; source: Deck }) {
  const { average } = deck;
  const cards = [...source.cards, ...(source.commanders ?? [])];
  const mostPlayed = Object.entries(deck.cardUses)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5);
  const actions = Object.entries(deck.actionLabels).sort((a, b) => b[1] - a[1]).slice(0, 6);
  return (
    <article className="min-w-0 space-y-4 rounded-xl border bg-card p-4">
      <h4 className="break-words font-semibold">{deck.deckIndex + 1} · {deck.name}</h4>
      <dl className="grid grid-cols-3 gap-2">
        {[
          ["Spells cast", average.casts],
          ["Lands played", average.landPlays],
          ["Mulligans", average.mulligans],
          ["Attackers", average.attackers],
          ["Blocks", average.blocks],
          ["Abilities", average.abilities],
        ].map(([label, value]) => (
          <div key={label} className="flex flex-col-reverse rounded-lg bg-muted p-2">
            <dt className="text-ui-meta text-muted-foreground">{label}</dt>
            <dd className="text-lg font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <div>
        <h5 className="mb-2 text-ui-label font-medium">Most played · total uses</h5>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
          {mostPlayed.map(([id, count]) => {
            const card = cards.find(({ identity }) => (identity.id || identity.name) === id);
            const src = card?.uris?.small || card?.uris?.normal;
            const name = card?.identity.name || id;
            return (
              <figure key={id} className="min-w-0">
                <div className="relative aspect-[5/7] overflow-hidden rounded-md bg-muted">
                  {src && (
                    <ScryfallImg src={src} alt="" loading="lazy" className="h-full w-full object-cover"
                      onError={(event) => { event.currentTarget.hidden = true; }} />
                  )}
                  <span className="absolute bottom-1 right-1 rounded bg-background px-1.5 text-ui-meta font-bold tabular-nums">
                    ×{count}
                  </span>
                </div>
                <figcaption className="mt-1 break-words text-ui-meta">{name}</figcaption>
              </figure>
            );
          })}
        </div>
        {!mostPlayed.length && <p className="text-ui-meta text-muted-foreground">No card plays recorded.</p>}
      </div>
      <details className="border-t pt-3 text-ui-label">
        <summary className="cursor-pointer">Actions & decisions</summary>
        <p className="my-2 text-ui-meta text-muted-foreground">
          {average.prompts} prompts and {average.passes} passes per game
        </p>
        {actions.map(([label, count]) => (
          <div className="flex justify-between gap-3 py-1" key={label}>
            <span className="min-w-0 break-words">{label}</span>
            <strong className="tabular-nums">{count}</strong>
          </div>
        ))}
      </details>
    </article>
  );
}

export function AiSimulationBreakdown({ summary, decks }: { summary: AiSimulationSummary; decks: Deck[] }) {
  return (
    <>
      <section className="space-y-3">
        <div>
          <h3 className="font-semibold">Seat balance</h3>
          <p className="text-ui-meta text-muted-foreground">
            Decks rotate between seats. Each bar shows the share of decided games won from that seat.
          </p>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fit,minmax(10rem,1fr))]">
          {summary.seatWins.map(({ seat, wins }) => {
            const rate = summary.decidedGames ? 100 * wins / summary.decidedGames : null;
            return (
              <div key={seat} className="space-y-2 rounded-xl border bg-card p-3 tabular-nums">
                <div className="flex flex-wrap justify-between gap-1">
                  <span>Seat {seat + 1}</span>
                  <strong>{rate === null ? "—" : Number(rate.toFixed(1)) + "%"}</strong>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-muted">
                  <div className="h-full rounded-full bg-primary" style={{ width: (rate ?? 0) + "%" }} />
                </div>
                <p className="text-ui-meta text-muted-foreground">{wins} wins / {summary.decidedGames} decided</p>
              </div>
            );
          })}
        </div>
      </section>
      <section className="space-y-3">
        <div>
          <h3 className="font-semibold">How each deck played</h3>
          <p className="text-ui-meta text-muted-foreground">
            Averages include all {summary.completedGames} completed games, including those without a winner.
          </p>
        </div>
        <div className="grid gap-3 lg:grid-cols-2">
          {summary.decks.map((deck) => (
            <DeckPlay key={deck.deckIndex} deck={deck} source={decks[deck.deckIndex]} />
          ))}
        </div>
      </section>
    </>
  );
}
