import type { AiLabPlaybackSpeed } from "./types";

/** One decision every 600ms gives a watchable pace at normal speed. */
export const AI_LAB_BASE_DECISION_DELAY_MS = 600;

/** Playback speed scales the delay inversely, keeping each control predictable. */
export function aiLabDecisionDelayMs(speed: AiLabPlaybackSpeed): number {
  return AI_LAB_BASE_DECISION_DELAY_MS / speed;
}
