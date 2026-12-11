import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describe, expect, it } from "vitest";
import {
  computeCost,
  loadBundledCatalog,
  parseModelsDevApi,
  PriceCatalog,
  withOneHourFor,
} from "../src/usage/pricing";

describe("model pricing catalog", () => {
  it("loads the bundled models.dev snapshot without network access", () => {
    const bundled = loadBundledCatalog();
    expect(bundled.count).toBeGreaterThan(100);
    const catalog = new PriceCatalog();
    // Runtime alias `claude` maps to `anthropic`.
    const opus = catalog.lookup("claude", "claude-opus-5");
    expect(opus).toBeDefined();
    expect(opus!.input).toBeGreaterThan(0);
    expect(opus!.output).toBeGreaterThan(0);
    expect(opus!.cacheRead).toBeGreaterThan(0);
    expect(opus!.cacheWrite).toBeGreaterThan(0);
    // Anthropic 1-hour cache write defaults to 2× input.
    expect(opus!.cacheWrite1h).toBeCloseTo(2 * opus!.input, 9);
  });

  it("computes cost to 1e-9 precision with separate input, output, cache read and cache write rates", () => {
    const price = withOneHourFor("claude-sonnet-test", {
      input: 3,
      output: 15,
      cacheRead: 0.3,
      cacheWrite: 3.75,
      cacheWrite1h: 0,
    });
    expect(price.cacheWrite1h).toBeCloseTo(6, 9);

    const cost = computeCost(price, {
      input: 100_000,
      output: 20_000,
      cacheRead: 500_000,
      cacheWrite: 50_000,
    });
    const expected =
      (100_000 * 3 + 20_000 * 15 + 500_000 * 0.3 + 50_000 * 3.75) / 1e6;
    expect(Math.abs(cost - expected)).toBeLessThan(1e-9);

    // Cache read/write rates differ from input rate and are reflected in the total.
    const asInput = ((100_000 + 500_000 + 50_000) * 3 + 20_000 * 15) / 1e6;
    expect(cost).not.toBeCloseTo(asInput, 6);
  });

  it("does not double-count reasoning tokens (already part of output)", () => {
    const catalog = new PriceCatalog({
      catalog: parseModelsDevApi({
        openai: {
          models: {
            "o3-test": {
              id: "o3-test",
              cost: { input: 2, output: 8, cache_read: 0.5 },
            },
          },
        },
      }),
    });
    const withoutReasoning = catalog.price("openai", "o3-test", {
      input: 10_000,
      output: 5_000,
      cacheRead: 0,
      cacheWrite: 0,
    });
    const withReasoning = catalog.price("openai", "o3-test", {
      input: 10_000,
      output: 5_000,
      cacheRead: 0,
      cacheWrite: 0,
      reasoning: 3_000,
    });
    expect(withReasoning.priceKnown).toBe(true);
    expect(Math.abs(withReasoning.cost - withoutReasoning.cost)).toBeLessThan(
      1e-9,
    );
    expect(
      Math.abs(withReasoning.cost - (10_000 * 2 + 5_000 * 8) / 1e6),
    ).toBeLessThan(1e-9);
  });

  it("marks unknown models as unpriced (cost = 0, priceKnown = false) without guessing", () => {
    const catalog = new PriceCatalog({
      catalog: parseModelsDevApi({
        anthropic: {
          models: {
            "claude-opus-5": {
              id: "claude-opus-5",
              cost: {
                input: 5,
                output: 25,
                cache_read: 0.5,
                cache_write: 6.25,
              },
            },
          },
        },
      }),
    });
    // Even a nearby name must not borrow claude-opus-5's price.
    const unknown = catalog.price("anthropic", "claude-opus-5-custom-ft", {
      input: 100_000,
      output: 50_000,
      cacheRead: 0,
      cacheWrite: 0,
    });
    expect(unknown.priceKnown).toBe(false);
    expect(unknown.cost).toBe(0);
  });

  it("applies context-length tiers based on total prompt tokens", () => {
    const catalog = new PriceCatalog({
      catalog: parseModelsDevApi({
        openai: {
          models: {
            "tiered-model": {
              id: "tiered-model",
              cost: {
                input: 2,
                output: 10,
                cache_read: 0.2,
                context_over_200k: { input: 4, output: 15, cache_read: 0.4 },
              },
            },
          },
        },
      }),
    });
    const under = catalog.price("openai", "tiered-model", {
      input: 100_000,
      output: 10_000,
      cacheRead: 50_000,
      cacheWrite: 0,
    });
    expect(
      Math.abs(under.cost - (100_000 * 2 + 10_000 * 10 + 50_000 * 0.2) / 1e6),
    ).toBeLessThan(1e-9);

    const over = catalog.price("openai", "tiered-model", {
      input: 150_000,
      output: 10_000,
      cacheRead: 100_000,
      cacheWrite: 0,
    });
    expect(
      Math.abs(over.cost - (150_000 * 4 + 10_000 * 15 + 100_000 * 0.4) / 1e6),
    ).toBeLessThan(1e-9);
  });

  it("prefers provider-reported cost when positive", () => {
    const catalog = new PriceCatalog({
      catalog: parseModelsDevApi({}),
    });
    const res = catalog.price(
      "custom",
      "unknown-model",
      { input: 1000, output: 500, cacheRead: 0, cacheWrite: 0 },
      0.042,
    );
    expect(res.priceKnown).toBe(true);
    expect(Math.abs(res.cost - 0.042)).toBeLessThan(1e-9);
  });

  it("refreshes from models.dev and preserves existing catalog on failure", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yuki-pricing-"));
    try {
      const cachePath = join(dir, "pricing-cache.json");
      const catalog = new PriceCatalog({
        cachePath,
        catalog: parseModelsDevApi({
          anthropic: {
            models: {
              "model-a": { id: "model-a", cost: { input: 1, output: 2 } },
            },
          },
        }),
      });
      const failed = await catalog.refresh(async () => {
        throw new Error("offline");
      });
      expect(failed.ok).toBe(false);
      expect(catalog.lookup("anthropic", "model-a")).toBeDefined();

      const ok = await catalog.refresh(
        async () =>
          new Response(
            JSON.stringify({
              anthropic: {
                models: {
                  "model-b": { id: "model-b", cost: { input: 3, output: 9 } },
                },
              },
            }),
            { status: 200 },
          ),
        () => 1_700_000_000_000,
      );
      expect(ok.ok).toBe(true);
      expect(ok.updatedAt).toBe(1_700_000_000_000);
      expect(catalog.lookup("anthropic", "model-b")?.output).toBe(9);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
