import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { applyMigrations, loadMigrations, openDatabase } from "../src/db";
import { Store } from "../src/store";
import { computeTaskUsage, computeTaskUsageBrief } from "../src/tasks/usage";
import { UsageLedger } from "../src/usage";
import { parseModelsDevApi, PriceCatalog } from "../src/usage/pricing";

function openTestStore(): { store: Store; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "yuki-usage-ledger-"));
  const db = openDatabase(join(dir, "test.sqlite"));
  applyMigrations(
    db,
    loadMigrations(
      fileURLToPath(new URL("../src/migrations/", import.meta.url)),
    ),
  );
  return {
    store: new Store(db),
    cleanup: () => {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

describe("UsageLedger and task usage queries", () => {
  it("aggregates agents, days, providers, models, and conversations accurately", () => {
    const { store, cleanup } = openTestStore();
    try {
      const now = Date.UTC(2026, 11, 12, 12, 0, 0);
      const pricing = new PriceCatalog({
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
      const ledger = new UsageLedger(store, { pricing, now: () => now });

      // Insert 3 rows: 2h ago (priced), 3d ago (unpriced), 10d ago (priced, error)
      const insert = (
        at: number,
        agentId: string | null,
        convId: string | null,
        provider: string,
        model: string,
        input: number,
        output: number,
        cacheRead: number,
        cacheWrite: number,
        cost: number,
        priceKnown: number,
        status: "ok" | "error" | "aborted" = "ok",
      ) => {
        store.run(
          `INSERT INTO usage (at, session_id, agent_id, conversation_id, provider, model,
            input, output, cache_read, cache_write, reasoning, total, cache_reported, cost, price_known, status)
           VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 1, ?, ?, ?)`,
          at,
          agentId,
          convId,
          provider,
          model,
          input,
          output,
          cacheRead,
          cacheWrite,
          input + output + cacheRead + cacheWrite,
          cost,
          priceKnown,
          status,
        );
      };

      insert(
        now - 2 * 3_600_000,
        "agent-1",
        "conv-1",
        "claude",
        "claude-opus-5",
        10_000,
        2_000,
        5_000,
        1_000,
        0.10875,
        1,
      );
      insert(
        now - 3 * 86_400_000,
        "agent-1",
        "conv-1",
        "codex",
        "unknown-model",
        4_000,
        1_000,
        0,
        0,
        0,
        0,
      );
      insert(
        now - 10 * 86_400_000,
        "agent-2",
        "conv-2",
        "claude",
        "claude-opus-5",
        20_000,
        4_000,
        0,
        0,
        0.2,
        1,
        "error",
      );

      const agents = ledger.agents(now);
      expect(agents).toHaveLength(2);
      const a1 = agents.find((a) => a.agentId === "agent-1")!;
      expect(a1.windows["5h"].total).toBe(18_000);
      expect(a1.windows["5h"].unpriced).toBe(0);
      expect(a1.windows["7d"].total).toBe(23_000);
      expect(a1.windows["7d"].unpriced).toBe(1);
      expect(Math.abs(a1.windows["30d"].cost - 0.10875)).toBeLessThan(1e-9);
      expect(a1.models).toHaveLength(2);

      const days = ledger.days(now);
      expect(days).toHaveLength(3);
      expect(days[days.length - 1]!.day).toBe("2026-12-12");

      const providers = ledger.providers(now);
      expect(
        providers.find((p) => p.provider === "claude")!.windows["30d"].failed,
      ).toBe(1);

      const models = ledger.models(now);
      expect(models[0]!.model).toBe("claude-opus-5");
      expect(models[0]!.total).toBe(42_000);

      // Conversation aggregation
      const c1 = ledger.conversation("conv-1")!;
      expect(c1.requests).toBe(2);
      expect(c1.total).toBe(23_000);
      expect(c1.unpriced).toBe(1);
      expect(Math.abs(c1.cost! - 0.10875)).toBeLessThan(1e-9);
      expect(ledger.conversation("conv-empty")).toBeNull();
    } finally {
      cleanup();
    }
  });

  it("prunes rows older than 30 days without affecting 5h/24h/7d windows", () => {
    const { store, cleanup } = openTestStore();
    try {
      const now = Date.UTC(2026, 11, 12, 12, 0, 0);
      const ledger = new UsageLedger(store, {
        pricing: new PriceCatalog({ catalog: parseModelsDevApi({}) }),
        now: () => now,
      });

      const add = (daysAgo: number, total: number) => {
        store.run(
          `INSERT INTO usage (at, session_id, agent_id, conversation_id, provider, model,
            input, output, cache_read, cache_write, reasoning, total, cache_reported, cost, price_known, status)
           VALUES (?, NULL, 'a1', NULL, 'claude', 'm1', ?, 0, 0, 0, NULL, ?, 0, 0, 0, 'ok')`,
          now - daysAgo * 86_400_000,
          total,
          total,
        );
      };

      add(31, 999_000); // older than 30d -> should be pruned
      add(5, 5_000);
      add(0.1, 1_000);

      const before5h = ledger.agents(now)[0]!.windows["5h"].total;
      const before24h = ledger.agents(now)[0]!.windows["24h"].total;
      const before7d = ledger.agents(now)[0]!.windows["7d"].total;

      const pruned = ledger.prune(now);
      expect(pruned).toBe(1);

      const after = ledger.agents(now)[0]!;
      expect(after.windows["5h"].total).toBe(before5h);
      expect(after.windows["24h"].total).toBe(before24h);
      expect(after.windows["7d"].total).toBe(before7d);
      expect(after.windows["30d"].total).toBe(6_000);
    } finally {
      cleanup();
    }
  });

  it("computes task usage and subtask rollup without double-counting shared sessions", () => {
    const { store, cleanup } = openTestStore();
    try {
      const now = Date.UTC(2026, 11, 12, 12, 0, 0);
      store.run(
        `INSERT INTO task (id, title, description, status, assignee_agent, created_at, updated_at)
         VALUES ('t-parent', 'Parent', '', 'in_progress', 'a1', ?, ?)`,
        now,
        now,
      );
      store.run(
        `INSERT INTO task (id, title, description, status, parent_id, assignee_agent, created_at, updated_at)
         VALUES ('t-child', 'Child', '', 'done', 't-parent', 'a1', ?, ?)`,
        now,
        now,
      );
      // Two runs on parent sharing session s1, one run on child with session s2
      store.run(
        `INSERT INTO task_run (id, task_id, status, session_id, created_at, started_at, finished_at)
         VALUES ('r1', 't-parent', 'completed', 's1', ?, ?, ?)`,
        now - 10_000,
        now - 10_000,
        now - 5_000,
      );
      store.run(
        `INSERT INTO task_run (id, task_id, status, session_id, continues_run_id, created_at, started_at, finished_at)
         VALUES ('r2', 't-parent', 'completed', 's1', 'r1', ?, ?, ?)`,
        now - 4_000,
        now - 4_000,
        now - 1_000,
      );
      store.run(
        `INSERT INTO task_run (id, task_id, status, session_id, created_at, started_at, finished_at)
         VALUES ('r3', 't-child', 'completed', 's2', ?, ?, ?)`,
        now - 8_000,
        now - 8_000,
        now - 6_000,
      );

      store.run(
        `INSERT INTO agent (id, name, runtime, created_at, updated_at)
         VALUES ('a1', 'Agent 1', 'claude', ?, ?)`,
        now,
        now,
      );
      store.run(
        `INSERT INTO session (id, agent_id, runtime, cwd, created_at, updated_at)
         VALUES ('s1', 'a1', 'claude', '/tmp', ?, ?), ('s2', 'a1', 'claude', '/tmp', ?, ?)`,
        now,
        now,
        now,
        now,
      );
      // Usage rows for s1 (in r1 and r2) and s2 (in r3)
      store.run(
        `INSERT INTO usage (at, session_id, agent_id, conversation_id, provider, model,
          input, output, cache_read, cache_write, reasoning, total, cache_reported, cost, price_known, status)
         VALUES (?, 's1', 'a1', NULL, 'claude', 'claude-opus-5', 1000, 200, 0, 0, NULL, 1200, 0, 0.01, 1, 'ok')`,
        now - 8_000,
      );
      store.run(
        `INSERT INTO usage (at, session_id, agent_id, conversation_id, provider, model,
          input, output, cache_read, cache_write, reasoning, total, cache_reported, cost, price_known, status)
         VALUES (?, 's1', 'a1', NULL, 'claude', 'claude-opus-5', 2000, 300, 0, 0, NULL, 2300, 0, 0.02, 1, 'ok')`,
        now - 2_000,
      );
      store.run(
        `INSERT INTO usage (at, session_id, agent_id, conversation_id, provider, model,
          input, output, cache_read, cache_write, reasoning, total, cache_reported, cost, price_known, status)
         VALUES (?, 's2', 'a1', NULL, 'claude', 'claude-opus-5', 500, 100, 0, 0, NULL, 600, 0, 0.005, 1, 'ok')`,
        now - 7_000,
      );

      const parentOnly = computeTaskUsage(store, "t-parent", false);
      expect(parentOnly.totals.tokens?.total).toBe(3_500);
      expect(parentOnly.runs).toHaveLength(2);
      expect(parentOnly.runs[0]!.tokens?.total).toBe(1_200);
      expect(parentOnly.runs[1]!.tokens?.total).toBe(2_300);

      const withSubtasks = computeTaskUsage(store, "t-parent", true);
      expect(withSubtasks.totals.tokens?.total).toBe(4_100);
      expect(withSubtasks.taskIds).toEqual(["t-parent", "t-child"]);

      const brief = computeTaskUsageBrief(store, "t-parent", true);
      expect(brief?.tokens?.total).toBe(4_100);
      expect(brief?.model).toBe("claude-opus-5");

      // A row from before either run of the shared session belongs to the first run, not the last.
      store.run(
        `INSERT INTO usage (at, session_id, agent_id, conversation_id, provider, model,
          input, output, cache_read, cache_write, reasoning, total, cache_reported, cost, price_known, status)
         VALUES (?, 's1', 'a1', NULL, 'claude', 'claude-opus-5', 50, 50, 0, 0, NULL, 100, 0, 0, 1, 'ok')`,
        now - 20_000,
      );
      const early = computeTaskUsage(store, "t-parent", false);
      expect(early.runs[0]!.tokens?.total).toBe(1_300);
      expect(early.runs[1]!.tokens?.total).toBe(2_300);
      expect(early.totals.tokens?.total).toBe(3_600);
    } finally {
      cleanup();
    }
  });
});
