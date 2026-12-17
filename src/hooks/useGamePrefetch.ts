import { useEffect, useRef } from "react";
import { useGameStore } from "@/stores/useGameStore";
import { prefetchCards } from "@/stores/useScryfallStore";
import { asDeckCard, asGameDeckCard, getDeckCardPool } from "@/lib/decks";
import type { ClientGameView } from "@/stores/gameStore.types";
import type { Deck, DeckCard } from "@/protocol/deck";
import { renderCard } from "@/lib/cardRenderer";
import { releaseCardRaster } from "@/lib/cardRenderTypes";
import {
  libraryTopRendered,
  manabrewRenderVariants,
  registerGameDecks,
  warmDeckFaces,
} from "@/lib/cardFaceWarmup";
import { isForgeWasmActive } from "@/lib/forgeWasm";
import { usePreferencesStore } from "@/stores/usePreferencesStore";
import { gameCardFaceIndex } from "@/lib/gameCard";
import { loadCardBack } from "@/pixi/cardBackTexture";

export type GamePrefetchMode = "visible" | "full";

const GAME_LOADING_CAP_MS = 10_000;
const LIBRARY_TOP_ARRIVAL_MS = 3_000;
const DECK_IMAGE_CONCURRENCY = 6;

function cardsToPrefetchNext(view: ClientGameView, gameDecks: Record<string, Deck>): DeckCard[] {
  const cards: DeckCard[] = [];
  const visible = [
    ...view.players.flatMap((player) => [
      ...player.commandZone,
      ...player.graveyard,
      ...player.exile,
      ...player.library.slice(0, 4),
    ]),
    ...view.battlefield,
  ].filter((card) => !card.isFaceDown && card.identity.name !== "Hidden Card");
  for (const card of visible) {
    const deck = gameDecks[card.ownerId];
    if (deck) cards.push(asDeckCard(deck, card));
  }
  return cards;
}

async function prefetchAllCards(
  likelyCards: DeckCard[],
  deckCards: DeckCard[],
  signal: AbortSignal,
  showProgress: boolean,
): Promise<void> {
  const printedCards = [...likelyCards, ...deckCards];
  const needsArt = usePreferencesStore.getState().battlefieldCardStyle === "art";
  const total = printedCards.length + (needsArt ? deckCards.length : 0);
  let loaded = 0;
  const publishProgress = () => {
    if (showProgress && !signal.aborted) {
      useGameStore.setState({ cardPrefetchProgress: { loaded, total } });
    }
  };
  publishProgress();
  const onSettled = () => {
    loaded += 1;
    publishProgress();
  };
  const artFirst = usePreferencesStore.getState().battlefieldCardStyle === "art";
  const loadArt = () =>
    prefetchCards(deckCards, "art", onSettled, {
      concurrency: DECK_IMAGE_CONCURRENCY,
      isCancelled: () => signal.aborted,
    });
  if (artFirst) await loadArt();
  await prefetchCards(printedCards, "full", onSettled, {
    concurrency: DECK_IMAGE_CONCURRENCY,
    isCancelled: () => signal.aborted,
  });
  if (!artFirst) await loadArt();
}

async function renderOpeningCards(): Promise<void> {
  const { gameView, gameDecks } = useGameStore.getState();
  const faces = (gameView?.players ?? [])
    .flatMap((player) => [...player.hand, ...player.commandZone])
    .filter(
      (card) => !card.isFaceDown && card.identity.name && card.identity.name !== "Hidden Card",
    )
    .flatMap((card) => {
      const deckCard = asGameDeckCard(gameDecks, card);
      const faceIndex = gameCardFaceIndex(card);
      const indices: (0 | 1)[] = deckCard.backFace
        ? [faceIndex, faceIndex === 0 ? 1 : 0]
        : [faceIndex];
      return indices.map((face) => ({ card, deckCard, faceIndex: face }));
    });
  const variants = manabrewRenderVariants();
  if (variants.length * faces.length === 0) return;
  useGameStore.setState({ isRenderingCards: true });
  await Promise.allSettled(
    variants.flatMap((options) =>
      faces.map((request) => renderCard(request, undefined, options).then(releaseCardRaster)),
    ),
  );
}

function renderOpeningHand(since: number): Promise<unknown> | undefined {
  const { gameView, myPlayerSlot, isMultiplayer, isHost } = useGameStore.getState();
  const me = gameView?.players.find((player) => player.id === myPlayerSlot);
  if (!isForgeWasmActive() || (isMultiplayer && !isHost) || !me || me.hand.length > 0) return;
  return libraryTopRendered(since, LIBRARY_TOP_ARRIVAL_MS);
}

function renderDeckPools(): Promise<void> {
  const { gameDecks, myPlayerSlot } = useGameStore.getState();
  const decks = Object.entries(gameDecks);
  return warmDeckFaces(
    decks.filter(([slot]) => slot === myPlayerSlot).map(([, deck]) => deck),
    decks.filter(([slot]) => slot !== myPlayerSlot).map(([, deck]) => deck),
  );
}

export function useGamePrefetch(mode: GamePrefetchMode, waitForCompleteDeck = false): void {
  const hasGameView = useGameStore((s) => s.gameView !== null);
  const isPrefetchingCards = useGameStore((s) => s.isPrefetchingCards);
  const startedRef = useRef(false);
  const loadingSinceRef = useRef(0);
  const activePrefetchRef = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      activePrefetchRef.current?.abort();
      startedRef.current = false;
    },
    [],
  );

  useEffect(() => {
    if (!hasGameView) {
      activePrefetchRef.current?.abort();
      startedRef.current = false;
    }
    if (!isPrefetchingCards) {
      startedRef.current = false;
      loadingSinceRef.current = 0;
      return;
    }
    loadingSinceRef.current ||= performance.now();
    const { gameView, gameDecks: decks } = useGameStore.getState();
    if (!gameView || startedRef.current) return;
    startedRef.current = true;

    activePrefetchRef.current?.abort();
    const controller = new AbortController();
    activePrefetchRef.current = controller;
    const { signal } = controller;
    registerGameDecks(decks);
    void loadCardBack().catch(() => undefined);
    const likelyCards = cardsToPrefetchNext(gameView, decks);
    const deckCards = Object.values(decks).flatMap(getDeckCardPool);
    const toVisibleDeckCards = (cards: ClientGameView["battlefield"]) =>
      cards
        .filter(
          (card) => !card.isFaceDown && card.identity.name && card.identity.name !== "Hidden Card",
        )
        .map((card) => asGameDeckCard(decks, card));
    const battlefieldCards = toVisibleDeckCards(gameView.battlefield);
    const visibleCards = toVisibleDeckCards(
      gameView.players.flatMap((player) => [...player.hand, ...player.commandZone]),
    );
    const artStyle = usePreferencesStore.getState().battlefieldCardStyle === "art";
    const waitForDeck =
      mode === "full" &&
      (waitForCompleteDeck || usePreferencesStore.getState().battlefieldCardStyle !== "frame");
    const openingImages = Promise.all([
      prefetchCards(visibleCards),
      prefetchCards(battlefieldCards, artStyle ? "art" : "full"),
    ]);
    const ready = Promise.all([
      openingImages.then(() => (signal.aborted ? undefined : renderOpeningCards())),
      waitForDeck
        ? openingImages.then(() => prefetchAllCards(likelyCards, deckCards, signal, true))
        : undefined,
      renderOpeningHand(loadingSinceRef.current),
    ]).then(async () => {
      // AI Lab waits for every deck image and rendered card face before
      // revealing the spectator board.
      if (waitForCompleteDeck && !signal.aborted) await renderDeckPools();
    });
    const cap = new Promise<void>((resolve) => setTimeout(resolve, GAME_LOADING_CAP_MS));
    const completion = waitForCompleteDeck ? ready : Promise.race([ready, cap]);
    void completion
      .catch((error) => console.warn("[game prefetch] card preparation failed:", error))
      .finally(() => {
        if (signal.aborted) return;
        useGameStore.setState({ isPrefetchingCards: false });
        if (!waitForCompleteDeck) void renderDeckPools();
        if (!waitForDeck) {
          void openingImages.then(() => prefetchAllCards(likelyCards, deckCards, signal, false));
        }
      });
  }, [hasGameView, isPrefetchingCards, mode, waitForCompleteDeck]);
}
