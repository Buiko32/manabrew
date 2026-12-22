import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { AiSimulationReport } from "./AiSimulationReport";
import type {
  SimulationStatus,
  AiSimulationSummary,
  AiSimulationWorkerMessage,
} from "@/game/aiSimulation.types";

import type { SimulationRun } from "@/game/aiSimulationStorage";

export interface AiSimulationPanelProps {
  run: SimulationRun;
  onClose: (discardCompleted: boolean) => void;
}

export function AiSimulationPanel({
  run,
  onClose,
}: AiSimulationPanelProps) {
  const { decks, games, startingLife } = run;
  const [status, setStatus] = useState<SimulationStatus | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const [completed, setCompleted] = useState(0);
  const [total, setTotal] = useState(games);
  const [summary, setSummary] = useState<AiSimulationSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cancelRequested, setCancelRequested] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [initializing, setInitializing] = useState(true);
  // Two concurrent games on desktop; phone/tablet browsers keep one game
  // to avoid doubling the WASM engine's memory footprint.
  const parallelGamesRef = useRef(
    typeof window !== "undefined" &&
      ((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8) > 4 &&
      window.matchMedia("(min-width: 768px) and (pointer: fine)").matches
      ? 2
      : 1,
  );

  useEffect(() => {
    // Forge uses a SharedArrayBuffer transport; silently starting without
    // cross-origin isolation leaves mobile browsers stuck on "Preparing".
    if (!globalThis.crossOriginIsolated || typeof SharedArrayBuffer === "undefined") {
      setInitializing(false);
      setError(
        "The game engine requires a cross-origin isolated page (COOP/COEP and SharedArrayBuffer). Open the site in a current browser over HTTPS, or check the proxy headers.",
      );
      return;
    }
    if (typeof Worker === "undefined") {
      setInitializing(false);
      setError("This browser does not support background workers required for AI simulation.");
      return;
    }

    let worker: Worker;
    try {
      worker = new Worker(new URL("../../workers/ai-simulation.worker.ts", import.meta.url), {
        type: "module",
      });
    } catch (cause) {
      setInitializing(false);
      setError(cause instanceof Error ? cause.message : "Unable to launch the simulation worker.");
      return;
    }
    workerRef.current = worker;
    const visibility = () => worker.postMessage({ type: "visibility", hidden: document.hidden });
    document.addEventListener("visibilitychange", visibility);
    const stopWorker = () => {
      document.removeEventListener("visibilitychange", visibility);
      worker.terminate();
      if (workerRef.current === worker) workerRef.current = null;
    };
    worker.onmessage = (event: MessageEvent<AiSimulationWorkerMessage>) => {
      const message = event.data;
      if (message.type === "ready" || message.type === "progress") setStatus(message);
      else stopWorker();
      if (message.type === "ready") {
        setCompleted(message.completed);
        setInitializing(false);
      } else if (message.type === "progress") {
        setInitializing(false);
        setCompleted(message.completed);
        setTotal(message.total);
      } else if (message.type === "complete" || message.type === "cancelled") {
        setInitializing(false);
        setSummary(message.summary);
        setCompleted(message.summary.completedGames);
        setTotal(message.summary.requestedGames);
        setCancelRequested(message.type === "cancelled");
      } else {
        setInitializing(false);
        setError(message.message);
      }
    };
    worker.onerror = (event) => {
      event.preventDefault();
      stopWorker();
      setInitializing(false);
      setError(event.message || "The simulation worker could not load. Check the WASM assets.");
    };
    worker.onmessageerror = () => {
      stopWorker();
      setInitializing(false);
      setError("The simulation worker sent an invalid message.");
    };
    try {
      worker.postMessage({
        type: "start",
        run,
        hidden: document.hidden,
        parallelGames: parallelGamesRef.current,
      });
    } catch (cause) {
      setInitializing(false);
      setError(cause instanceof Error ? cause.message : "Could not send decks to the worker.");
      stopWorker();
    }
    return stopWorker;
  }, [run, attempt]);

  function cancel(): void {
    setCancelRequested(true);
    try {
      workerRef.current?.postMessage({ type: "cancel" });
    } catch {
      workerRef.current?.terminate();
      setError("Could not stop cleanly. Retry to recover saved games.");
    }
  }

  function retry(): void {
    setStatus(null);
    setSummary(null);
    setError(null);
    setCompleted(0);
    setTotal(games);
    setCancelRequested(false);
    setInitializing(true);
    setAttempt((value) => value + 1);
  }

  const running = !summary && !error;
  const close = () => onClose(summary?.completedGames === games);
  const wins = summary?.decks.map((deck) => deck.wins) ?? status?.wins ?? [];
  const title = error ? "Simulation interrupted"
    : summary ? completed < total ? "Partial results" : "Matchup results"
    : cancelRequested ? "Stopping simulation…"
    : initializing ? "Preparing simulation…" : "Simulating games";
  const canResume = status?.persistent && completed < total;

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !running) close(); }}>
      <DialogContent
        className={`flex max-w-6xl flex-col gap-0 overflow-hidden rounded-xl p-0 ${running ? "[&>button]:hidden" : ""}`}
        onInteractOutside={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => { if (running) event.preventDefault(); }}
      >
        <header className="shrink-0 space-y-2 border-b px-4 py-4 pr-12 sm:px-6 sm:pr-14">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <DialogTitle>{title}</DialogTitle>
            <span className="text-ui-label font-medium tabular-nums" role="status">{completed} / {total} games</span>
          </div>
          <DialogDescription className="text-ui-meta">
            AI Lab · {decks.length} decks · {startingLife} starting life
          </DialogDescription>
          {running && (
            <progress aria-label="Games completed" className="block h-2 w-full accent-primary" max={total} value={completed} />
          )}
        </header>
        <div className="min-h-0 space-y-5 overflow-y-auto overscroll-contain p-4 sm:p-6">
          {error && <p role="alert" className="break-words text-destructive">{error}</p>}
          {status && !status.persistent && (
            <p role="alert" className="text-destructive">Local saving failed. Closing may lose recent results.</p>
          )}
          {completed > 0 && wins.length > 0 ? (
            <AiSimulationReport decks={decks} wins={wins} completed={completed} summary={summary} />
          ) : (
            <div className="space-y-2">
              <h3 className="font-semibold">{running ? "Waiting for the first result" : "No completed games"}</h3>
              {decks.map((deck, i) => (
                <p key={i} className="break-words text-ui-label text-muted-foreground">{i + 1} · {deck.name}</p>
              ))}
            </div>
          )}
          {(status || summary) && (
            <details className="border-t pt-3 text-ui-meta text-muted-foreground">
              <summary className="cursor-pointer font-medium">Engine details</summary>
              {status && (
                <p className="mt-2">
                  {status.parallel} at a time · Manabot WASM {(status.botBytes / 1048576).toFixed(1)} MiB
                  {" "} (initially {(status.baseline / 1048576).toFixed(1)} MiB)
                </p>
              )}
              {summary && completed > 0 && (
                <p className="mt-2">
                  Median game time {Math.round(summary.medianDurationMs / 1000)} s ·
                  Median response {summary.responseLatencyP50} ms · 90th percentile {summary.responseLatencyP90} ms · 99th percentile {summary.responseLatencyP99} ms
                </p>
              )}
            </details>
          )}
        </div>
        <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t px-4 py-3 sm:px-6">
          {canResume && (
            <p className="mr-auto text-ui-meta text-muted-foreground">
              Saved on this device. Resume in AI Lab.
            </p>
          )}
          {summary && completed === total && status?.persistent !== false && (
            <p className="mr-auto text-ui-meta text-muted-foreground">Closing removes this report unless you keep it.</p>
          )}
          {running && (initializing || cancelRequested) && (
            <Button variant="ghost" onClick={close}>Close</Button>
          )}
          {running ? (
            <Button variant="outline" onClick={cancel} disabled={cancelRequested}>
              {cancelRequested ? "Stopping…" : completed ? "Stop & view results" : "Stop simulation"}
            </Button>
          ) : (
            <>
              <Button variant="ghost" onClick={close}>Close</Button>
              {summary && completed === total && status?.persistent !== false && (
                <Button variant="primary" onClick={() => onClose(false)}>Keep in AI Lab</Button>
              )}
              {(error || canResume) && (
                <Button variant="primary" onClick={retry}>{canResume ? "Resume" : "Retry"}</Button>
              )}
            </>
          )}
        </footer>
      </DialogContent>
    </Dialog>
  );
}
