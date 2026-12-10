import { describe, expect, it } from "vitest";
import { aiLabDecisionDelayMs } from "./aiLabPlaybackSpeed";

describe("AI Lab playback speed", () => {
  it("uses a deliberate 1x pace and preserves proportional speed controls", () => {
    expect(aiLabDecisionDelayMs(0.5)).toBe(1200);
    expect(aiLabDecisionDelayMs(1)).toBe(600);
    expect(aiLabDecisionDelayMs(2)).toBe(300);
  });
});
