import { describe, expect, it } from "vitest";
import type { Event, TokenTotals } from "@botiverse/oar";
import type { AssistantMessage } from "@eta/client-contracts";
import { Fold, isCounterReset, usageBetween } from "../src/sessions/fold";

function usageEvent(tokens: TokenTotals): Event {
  return {
    kind: "usage",
    agentPath: [],
    usage: { tokens },
  } as unknown as Event;
}

function textEvent(text: string, messageId: string): Event {
  return {
    kind: "text_delta",
    agentPath: [],
    text,
    messageId,
  } as unknown as Event;
}

function runTurn(
  charged: TokenTotals | undefined,
  text: string,
  tokens: TokenTotals,
  messageId: string,
): { message: AssistantMessage; charged: TokenTotals | undefined } {
  const fold = new Fold("claude", "claude-opus-5", charged);
  fold.see(textEvent(text, messageId));
  fold.see(usageEvent(tokens));
  fold.end({ status: "completed" });
  const rows = fold.take();
  const message = rows[0] as AssistantMessage;
  return { message, charged: fold.charged };
}

describe("fold usage across normal rounds, compaction, and counter resets", () => {
  it("sums two normal cumulative rounds accurately", () => {
    // Round 1: 100k input (incl 20k cacheRead), 5k output
    const r1 = runTurn(
      undefined,
      "round 1",
      { input: 100_000, output: 5_000, cacheRead: 20_000, cacheWrite: 0 },
      "m1",
    );
    expect(r1.message.usage.input).toBe(80_000);
    expect(r1.message.usage.cacheRead).toBe(20_000);
    expect(r1.message.usage.output).toBe(5_000);
    expect(r1.message.usage.totalTokens).toBe(105_000);

    // Round 2: cumulative 200k input (incl 80k cacheRead), 12k output
    const r2 = runTurn(
      r1.charged,
      "round 2",
      { input: 200_000, output: 12_000, cacheRead: 80_000, cacheWrite: 0 },
      "m2",
    );
    expect(r2.message.usage.input).toBe(40_000);
    expect(r2.message.usage.cacheRead).toBe(60_000);
    expect(r2.message.usage.output).toBe(7_000);
    expect(r2.message.usage.totalTokens).toBe(107_000);

    const total = r1.message.usage.totalTokens + r2.message.usage.totalTokens;
    expect(total).toBe(212_000);
  });

  it("accumulates a post-compaction round without subtracting prior tokens", () => {
    // Before compaction: 200k total
    const r1 = runTurn(
      undefined,
      "before compaction",
      { input: 190_000, output: 10_000, cacheRead: 0, cacheWrite: 0 },
      "m1",
    );
    expect(r1.message.usage.totalTokens).toBe(200_000);

    // Compaction summary request (cumulative continues growing by 5k)
    const compact = runTurn(
      r1.charged,
      "summary",
      { input: 194_000, output: 11_000, cacheRead: 0, cacheWrite: 0 },
      "m2",
    );
    expect(compact.message.usage.totalTokens).toBe(5_000);

    // Post-compaction turn: runtime resets its cumulative counter to 10k
    const r2 = runTurn(
      compact.charged,
      "after compaction",
      { input: 9_000, output: 1_000, cacheRead: 0, cacheWrite: 0 },
      "m3",
    );
    expect(r2.message.usage.input).toBe(9_000);
    expect(r2.message.usage.output).toBe(1_000);
    expect(r2.message.usage.totalTokens).toBe(10_000);

    const grandTotal =
      r1.message.usage.totalTokens +
      compact.message.usage.totalTokens +
      r2.message.usage.totalTokens;
    expect(grandTotal).toBe(215_000);
  });

  it("treats a counter reset as a fresh delta and continues accumulating afterwards", () => {
    expect(
      isCounterReset(
        { input: 200_000, output: 5_000 },
        { input: 10_000, output: 1_000 },
      ),
    ).toBe(true);

    const delta = usageBetween(
      { input: 200_000, output: 5_000, cacheRead: 100_000, cacheWrite: 10_000 },
      { input: 10_000, output: 1_000, cacheRead: 4_000, cacheWrite: 0 },
    );
    expect(delta).toBeDefined();
    expect(delta!.input).toBe(6_000);
    expect(delta!.cacheRead).toBe(4_000);
    expect(delta!.output).toBe(1_000);
    expect(delta!.totalTokens).toBe(11_000);

    // Subsequent turn after reset grows from the reset baseline.
    const r1 = runTurn(
      undefined,
      "pre-reset",
      { input: 200_000, output: 5_000, cacheRead: 100_000, cacheWrite: 10_000 },
      "m1",
    );
    const r2 = runTurn(
      r1.charged,
      "post-reset-1",
      { input: 10_000, output: 1_000, cacheRead: 4_000, cacheWrite: 0 },
      "m2",
    );
    const r3 = runTurn(
      r2.charged,
      "post-reset-2",
      { input: 25_000, output: 3_000, cacheRead: 12_000, cacheWrite: 0 },
      "m3",
    );
    expect(r3.message.usage.input).toBe(7_000);
    expect(r3.message.usage.cacheRead).toBe(8_000);
    expect(r3.message.usage.output).toBe(2_000);
    expect(r3.message.usage.totalTokens).toBe(17_000);

    const sum =
      r1.message.usage.totalTokens +
      r2.message.usage.totalTokens +
      r3.message.usage.totalTokens;
    expect(sum).toBe(205_000 + 11_000 + 17_000);
  });

  it("does not treat an expired cache as a reset while the running total still grows", () => {
    expect(
      isCounterReset(
        { input: 100_000, output: 5_000, cacheRead: 20_000, cacheWrite: 4_000 },
        { input: 120_000, output: 8_000, cacheRead: 10_000, cacheWrite: 1_000 },
      ),
    ).toBe(false);

    const delta = usageBetween(
      { input: 100_000, output: 5_000, cacheRead: 20_000, cacheWrite: 4_000 },
      { input: 120_000, output: 8_000, cacheRead: 10_000, cacheWrite: 1_000 },
    );
    expect(delta).toBeDefined();
    // Input grew by 20k and still includes the cache that remains; the expired cache is not
    // a new write, and the whole previous context is not counted again.
    expect(delta!.input).toBe(20_000);
    expect(delta!.cacheRead).toBe(0);
    expect(delta!.cacheWrite).toBe(0);
    expect(delta!.output).toBe(3_000);
    expect(delta!.totalTokens).toBe(23_000);
  });
});
