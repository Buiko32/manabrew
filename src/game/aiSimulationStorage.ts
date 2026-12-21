import type { Deck } from "../protocol/deck";
import type { AiSimulationGameResult } from "./aiSimulation.types";

export interface SimulationRun {
  id: string;
  owner: string;
  seedBase: number;
  decks: Deck[];
  games: number;
  startingLife: number;
}

export interface SavedGame {
  result: AiSimulationGameResult;
  latencies: Map<number, number>;
}

function open(owner: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("manabrew-ai-v1-" + owner, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("runs");
      request.result.createObjectStore("games");
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

async function transaction<T>(
  owner: string,
  mode: IDBTransactionMode,
  operation: (runs: IDBObjectStore, games: IDBObjectStore) => () => T,
): Promise<T> {
  const db = await open(owner);
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(["runs", "games"], mode);
      tx.onabort = () => reject(tx.error ?? new Error("Simulation save aborted."));
      const read = operation(tx.objectStore("runs"), tx.objectStore("games"));
      tx.oncomplete = () => resolve(read());
    });
  } finally {
    db.close();
  }
}

function gameKeys(id: string) {
  return IDBKeyRange.bound([id, 1], [id, 250]);
}

export function listRuns(owner: string) {
  return transaction(owner, "readonly", (runs, games) => {
    const all = runs.getAll() as IDBRequest<SimulationRun[]>;
    const counts: IDBRequest<number>[] = [];
    all.onsuccess = () => {
      for (const run of all.result) counts.push(games.count(gameKeys(run.id)));
    };
    return () => all.result.map((run, i) => ({ run, completed: counts[i].result }));
  });
}

export function restoreRun(run: SimulationRun) {
  return transaction(run.owner, "readwrite", (runs, games) => {
    runs.put(run, run.id);
    const saved = games.getAll(gameKeys(run.id)) as IDBRequest<SavedGame[]>;
    return () => saved.result;
  });
}

export function saveGame(run: SimulationRun, game: SavedGame) {
  return transaction(run.owner, "readwrite", (runs, games) => {
    const key = runs.getKey(run.id);
    key.onsuccess = () => {
      if (key.result) games.put(game, [run.id, game.result.game]);
    };
    return () => Boolean(key.result);
  });
}

export function deleteRun(run: SimulationRun) {
  return transaction(run.owner, "readwrite", (runs, games) => {
    runs.delete(run.id);
    games.delete(gameKeys(run.id));
    return () => undefined;
  });
}
