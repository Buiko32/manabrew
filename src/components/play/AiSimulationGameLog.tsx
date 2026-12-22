import { useState } from "react";
import type { AiSimulationSummary } from "@/game/aiSimulation.types";

const outcomes: Record<string, string> = {
  stalled: "No progress",
  timeout: "Time limit",
  engine_error: "Engine error",
  invalid_prompt_id: "Invalid move request",
  "game:forced_end": "Forced end",
  "game:over": "No winner",
};

export function AiSimulationGameLog({ summary }: { summary: AiSimulationSummary }) {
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
          <li key={game.game} className="flex items-start gap-2 py-3">
            <span className="w-10 shrink-0 text-muted-foreground">#{game.game}</span>
            <div className="min-w-0 flex-1 break-words">
              {game.winnerDeckIndex === null
                ? outcomes[game.outcome] ?? "No winner"
                : summary.decks[game.winnerDeckIndex].name + " won"}
              {game.finalLifeByDeck?.some((life) => life != null) && (
                <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-ui-meta text-muted-foreground">
                  <span>Final life</span>
                  {summary.decks.map(({ deckIndex, name }) => (
                    <span key={deckIndex}>
                      {deckIndex + 1} · {name} <strong className="text-foreground">{game.finalLifeByDeck?.[deckIndex] ?? "—"}</strong>
                    </span>
                  ))}
                </div>
              )}
            </div>
            <span>{game.turns} turns</span>
          </li>
        ))}
      </ol>
    </details>
  );
}
