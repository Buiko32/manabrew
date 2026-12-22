import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { matchPath, Navigate, useLocation, useNavigate } from "react-router-dom";
import { cancelPendingGameLaunch, useGameStore } from "@/stores/useGameStore";
import { useServerStore } from "@/stores/useServerStore";
import { OfflinePlaySetup } from "@/components/play/OfflinePlaySetup";
import { AiSimulationPanel } from "@/components/play/AiSimulationPanel";
import { getFormat } from "@/lib/formats";
import { useAuthStore } from "@/stores/useAuthStore";
import { Button } from "@/components/ui/button";
import { listRuns, deleteRun, type SimulationRun } from "@/game/aiSimulationStorage";
import type { SelectedDeck } from "@/components/lobby/deckSelection.types";
import { OfflinePlayShell } from "@/components/play/OfflinePlayShell";
import { PlayHome } from "@/components/play/PlayHome";
import { DeckPlayActions } from "@/components/play/DeckPlayActions";
import Game from "./Game";
import { isLiveEngineGameRouteState } from "@/game/engineGameLaunch";
import { ROUTES } from "@/lib/constants";
import { resolveOfflineEngine } from "@/lib/offlineEngine";
import Limited from "./Limited";
import { completeLimitedMatch, peekLimitedMatchReturn } from "@/game/limitedSession";
import { useMultiplayerLimitedStore } from "@/stores/useMultiplayerLimitedStore";
import {
  activeGameSessionAtPageLoad,
  isActiveGameSessionAtPageLoadCurrent,
} from "@/lib/activeGameSession";
import type { SinglePlayerSetup } from "@/game/singlePlayerSetup";
import SharedDeck from "@/views/SharedDeck";

const consumedMultiplayerLaunches = new Set<string>();

export default function Play() {
  const location = useLocation();
  const navigate = useNavigate();
  const {
    isGameActive,
    gameView,
    currentPrompt,
    gameInstanceId,
    isRestartingGame,
    startGame,
    startMultiplayerGame,
    setMultiplayerState,
  } = useGameStore();
  const multiplayerStarted = useRef(false);
  const owner = useAuthStore((state) => state.account?.id ?? "guest");
  const [simulationRequest, setSimulationRequest] = useState<SimulationRun | null>(null);
  const [saved, setSaved] = useState<Awaited<ReturnType<typeof listRuns>>>([]);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [storageError, setStorageError] = useState(false);
  const currentRun = simulationRequest?.owner === owner ? simulationRequest : null;

  function openSimulation(run: SimulationRun) {
    setConfirmDelete(null);
    setSaved([]);
    setSimulationRequest(run);
  }

  useEffect(() => {
    if (!__AI_SIMULATION_ENABLED__ || currentRun ||
        location.pathname.replace(/\/$/, "") !== ROUTES.PLAY_OFFLINE_AI) return;
    let active = true;
    void listRuns(owner).then((runs) => {
      if (active) {
        setSaved(runs.sort((a, b) => b.run.seedBase - a.run.seedBase));
        setStorageError(false);
      }
    }).catch(() => {
      if (active) setStorageError(true);
    });
    return () => { active = false; };
  }, [owner, currentRun, location.pathname]);

  async function discard(run: SimulationRun) {
    try {
      await deleteRun(run);
      setSaved((items) => items.filter((item) => item.run.id !== run.id));
    } catch {
      setStorageError(true);
    }
  }

  const gameWasActive = useRef(false);
  const completedGame = useRef(false);
  const routeKey = useRef(location.key);
  useLayoutEffect(() => {
    routeKey.current = location.key;
    gameWasActive.current = false;
    multiplayerStarted.current = false;
    completedGame.current = false;
  }, [location.key]);
  const pathname =
    location.pathname.length > 1 ? location.pathname.replace(/\/+$/, "") : location.pathname;
  const routeState = location.state;
  const exitTo =
    routeState &&
    typeof routeState === "object" &&
    "exitTo" in routeState &&
    typeof routeState.exitTo === "string"
      ? routeState.exitTo
      : ROUTES.PLAY;
  const deckRoute = matchPath(`${ROUTES.PLAY_DECK}/:localSavedDeckId`, pathname);
  const preSelectedDeckId =
    routeState &&
    typeof routeState === "object" &&
    "preSelectedDeckId" in routeState &&
    typeof routeState.preSelectedDeckId === "string"
      ? routeState.preSelectedDeckId
      : undefined;
  const preSelectedHubDeckId =
    routeState &&
    typeof routeState === "object" &&
    "preSelectedHubDeckId" in routeState &&
    typeof routeState.preSelectedHubDeckId === "string"
      ? routeState.preSelectedHubDeckId
      : undefined;
  const preSelectedDeck =
    routeState &&
    typeof routeState === "object" &&
    "preSelectedDeck" in routeState &&
    routeState.preSelectedDeck &&
    typeof routeState.preSelectedDeck === "object"
      ? (routeState.preSelectedDeck as SelectedDeck)
      : undefined;
  const gamePurpose =
    routeState &&
    typeof routeState === "object" &&
    "gamePurpose" in routeState &&
    routeState.gamePurpose === "playtest"
      ? "playtest"
      : "match";
  const singlePlayerSetup =
    routeState &&
    typeof routeState === "object" &&
    "singlePlayerSetup" in routeState &&
    routeState.singlePlayerSetup &&
    typeof routeState.singlePlayerSetup === "object"
      ? (routeState.singlePlayerSetup as SinglePlayerSetup)
      : undefined;
  const mpState = useMemo(
    () => (isLiveEngineGameRouteState(routeState) ? routeState : null),
    [routeState],
  );
  useEffect(() => cancelPendingGameLaunch, []);
  // Route state outlives the game; without this, ending a multiplayer game
  // falls back to the "Starting multiplayer game..." waiting screen.
  useEffect(() => {
    if (isGameActive) {
      gameWasActive.current = true;
      completedGame.current =
        (gameView?.gameOver ?? false) || currentPrompt?.input.type === "gameOver";
      return;
    }
    if (isRestartingGame) return;
    const limited = peekLimitedMatchReturn();
    if (limited) {
      const recovering = activeGameSessionAtPageLoad();
      if (
        !mpState &&
        recovering &&
        !recovering.isHost &&
        recovering.roomId === limited.roomId &&
        isActiveGameSessionAtPageLoadCurrent()
      )
        return;
      if (
        gameWasActive.current ||
        (limited.started &&
          (!mpState ||
            (consumedMultiplayerLaunches.has(location.key) && !multiplayerStarted.current)))
      ) {
        gameWasActive.current = false;
        navigate(limited.route, { replace: true });
      }
      return;
    }
    if (completedGame.current) {
      gameWasActive.current = false;
      return;
    }
    if (gameWasActive.current && mpState?.multiplayer) {
      gameWasActive.current = false;
      multiplayerStarted.current = false;
      const server = useServerStore.getState();
      const cleanup = server.currentRoom?.matchmade_bracket
        ? server.leaveRoom()
        : Promise.resolve();
      void cleanup.finally(() => {
        navigate(ROUTES.LOBBY, {
          replace: true,
        });
      });
      return;
    }
    if (mpState?.multiplayer && multiplayerStarted.current) {
      multiplayerStarted.current = false;
      const server = useServerStore.getState();
      const cleanup = mpState.isHost ? server.endGame().catch(() => undefined) : server.leaveRoom();
      void cleanup.finally(() => {
        if (
          routeKey.current !== location.key ||
          useGameStore.getState().isGameActive ||
          useGameStore.getState().isRestartingGame
        )
          return;
        navigate(ROUTES.LOBBY, {
          replace: true,
        });
      });
      return;
    }
    if (gameWasActive.current) {
      gameWasActive.current = false;
      navigate(exitTo, { replace: true });
    }
  }, [
    isGameActive,
    gameView,
    currentPrompt,
    mpState,
    navigate,
    exitTo,
    location.key,
    isRestartingGame,
  ]);
  useEffect(() => {
    const active = useGameStore.getState().isGameActive;
    if (
      !mpState?.multiplayer ||
      multiplayerStarted.current ||
      (!active &&
        peekLimitedMatchReturn()?.started &&
        consumedMultiplayerLaunches.has(location.key))
    )
      return;
    multiplayerStarted.current = true;
    consumedMultiplayerLaunches.add(location.key);
    // A re-mount on a live game (browser forward back onto this entry) must
    // not relaunch it: the store refuses the duplicate, and that refusal used
    // to read as a failed start, which ended the table for everyone.
    if (active) return;

    const {
      playerOrder,
      playerDecks,
      isHost,
      startingLife,
      myPlayerSlot,
      engine,
      format,
      hostPlayerSlot,
      botPlayerSlots,
    } = mpState;
    const recoverFromFailedStart = async () => {
      if (
        !multiplayerStarted.current ||
        routeKey.current !== location.key ||
        useGameStore.getState().isRestartingGame
      )
        return;
      multiplayerStarted.current = false;
      const limited = peekLimitedMatchReturn();
      if (limited) {
        let destination = limited.route;
        try {
          destination = (await completeLimitedMatch()) ?? destination;
        } catch (error) {
          useMultiplayerLimitedStore.getState().setError(String(error));
        }
        navigate(destination, { replace: true });
        return;
      }
      const server = useServerStore.getState();
      if (isHost) await server.endGame().catch(() => undefined);
      else await server.leaveRoom();
      navigate(ROUTES.LOBBY, {
        replace: true,
      });
    };
    const engineIndex = mpState.spectator ? -1 : parseInt(myPlayerSlot.replace("player-", ""), 10);
    if (!mpState.spectator && (Number.isNaN(engineIndex) || engineIndex < 0)) {
      void recoverFromFailedStart();
      return;
    }
    const decksByPlayer = playerOrder.flatMap((playerName) => {
      const selected = (playerDecks ?? []).find((entry) => entry.username === playerName);
      return selected ? [selected.deck] : [];
    });
    const commanderNamesByPlayer = playerOrder.map((playerName) => {
      const selected = (playerDecks ?? []).find((entry) => entry.username === playerName);
      return selected?.commander_name ?? null;
    });
    if (decksByPlayer.length !== playerOrder.length) {
      void recoverFromFailedStart();
      return;
    }
    setMultiplayerState(true, isHost, myPlayerSlot);
    void startMultiplayerGame(
      playerOrder,
      decksByPlayer,
      commanderNamesByPlayer,
      engineIndex,
      isHost,
      startingLife,
      engine,
      format,
      hostPlayerSlot,
      botPlayerSlots,
    ).then((started) => {
      if (!started) void recoverFromFailedStart();
    });
  }, [mpState, navigate, setMultiplayerState, startMultiplayerGame, location.key]);
  if (isGameActive || isRestartingGame) {
    return (
      <div className="h-full min-h-0 no-scrollbar">
        <Game key={gameInstanceId} exitTo={exitTo} />
      </div>
    );
  }
  if (mpState?.multiplayer) {
    return (
      <div className="flex flex-col items-center justify-center h-full gap-4">
        <div className="text-center space-y-2">
          <h1 className="text-2xl font-bold">Starting multiplayer game...</h1>
          <p className="text-muted-foreground">Waiting for game synchronization...</p>
        </div>
      </div>
    );
  }
  if (new URLSearchParams(location.search).has("d")) {
    return <SharedDeck key={location.search} />;
  }
  if (pathname === ROUTES.PLAY_OFFLINE) {
    return <Navigate to={ROUTES.PLAY_OFFLINE_CONSTRUCTED} replace />;
  }
  if (deckRoute?.params.localSavedDeckId) {
    let savedDeckId = deckRoute.params.localSavedDeckId;
    try {
      savedDeckId = decodeURIComponent(savedDeckId);
    } catch {
      savedDeckId = deckRoute.params.localSavedDeckId;
    }
    return <DeckPlayActions savedDeckId={savedDeckId} />;
  }
  if (pathname === ROUTES.PLAY) {
    return <PlayHome />;
  }
  if (pathname === ROUTES.PLAY_OFFLINE_LIMITED) {
    return (
      <OfflinePlayShell>{(modeToggle) => <Limited leadingControl={modeToggle} />}</OfflinePlayShell>
    );
  }
  const spectatorMode = pathname === ROUTES.PLAY_OFFLINE_AI;
  if (pathname !== ROUTES.PLAY_OFFLINE_CONSTRUCTED && !spectatorMode) {
    return <Navigate to={ROUTES.PLAY} replace />;
  }
  return (
    <OfflinePlayShell>
      {(modeToggle) => (
        <div className="flex h-full min-h-0 flex-col">
          {__AI_SIMULATION_ENABLED__ && spectatorMode && !currentRun && (
            <div className="max-h-[30%] shrink-0 overflow-auto px-4">
              {storageError && <p role="alert">Local simulation storage is unavailable.</p>}
              {saved.filter(({ run }) => run.owner === owner).map(({ run, completed }) => (
                <div key={run.id} className="mx-auto flex max-w-3xl flex-wrap items-center gap-2 border-b py-3">
                  <div className="min-w-0 flex-[1_1_13rem]">
                    <p className="break-words text-ui-label font-semibold">
                      {run.decks.map((deck) => deck.name).join(" vs ")}
                    </p>
                    <p className="text-ui-meta text-muted-foreground">
                      {completed === run.games ? "Saved report" : "In progress"} · {completed}/{run.games} games
                      {" · "}{new Date(run.seedBase * 1000).toLocaleString()}
                    </p>
                  </div>
                  {confirmDelete === run.id ? (
                    <>
                      <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(null)}>Cancel</Button>
                      <Button variant="destructive" size="sm" onClick={() => void discard(run)}>Confirm delete</Button>
                    </>
                  ) : (
                    <>
                      <Button variant="outline" size="sm" onClick={() => openSimulation(run)}>
                        {completed === run.games ? "View results" : "Resume"}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(run.id)}>Delete</Button>
                    </>
                  )}
                </div>
              ))}
            </div>
          )}
          <div className="min-h-0 flex-1">
            <OfflinePlaySetup
              key={location.key}
              singlePlayerSetup={singlePlayerSetup}
              leadingControl={modeToggle}
              preSelectedDeckId={preSelectedDeckId}
              preSelectedHubDeckId={preSelectedHubDeckId}
              preSelectedDeck={preSelectedDeck}
              spectator={spectatorMode}
              onStart={(playerDeck, opponentDecks, formatId, commanderName, setup) =>
                startGame(
                  gamePurpose,
                  playerDeck,
                  formatId,
                  commanderName,
                  opponentDecks,
                  setup?.engine ?? resolveOfflineEngine(),
                  undefined,
                  setup,
                  spectatorMode,
                )
              }
              onSimulate={
                __AI_SIMULATION_ENABLED__ && spectatorMode
                  ? (decks, formatId, games) => {
                      const selectedFormat = formatId || decks[0]?.format || "standard";
                      openSimulation({
                        id: crypto.randomUUID(),
                        seedBase: Math.floor(Date.now() / 1000),
                        owner,
                        decks,
                        games,
                        startingLife: getFormat(selectedFormat)?.deckRules.startingLife ?? 20,
                      });
                      return Promise.resolve(true);
                    }
                  : undefined
              }
            />
          </div>
          {__AI_SIMULATION_ENABLED__ && currentRun && (
            <AiSimulationPanel
              run={currentRun}
              onClose={(complete) => {
                if (complete) void discard(currentRun);
                setSimulationRequest(null);
              }}
            />
          )}
        </div>
      )}
    </OfflinePlayShell>
  );
}
