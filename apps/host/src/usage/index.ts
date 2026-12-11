/*
 * Host-side usage aggregation and retention ledger.
 *
 * Reads the `usage` table (one row per assistant message that reported tokens) and publishes:
 * - the `usage` target (`agents`, `days`, `providers`, `models`, `routines`, `pricing`),
 * - `usage.refreshPricing` to refresh the models.dev price catalog on demand,
 * - per-conversation totals (`conversation(id)`),
 * - periodic 30-day retention pruning (`prune()`).
 */
import {
  USAGE_WINDOWS,
  type AgentUsage,
  type ConversationUsage,
  type DayUsage,
  type ModelUsage,
  type ProviderUsage,
  type RoutineUsage,
  type UsagePricingStatus,
  type UsageTotals,
  type UsageWindow,
} from "@eta/client-contracts";
import type { Wire } from "../pipe/wire-service";
import type { Row, Store } from "../store";
import { op, publish } from "../wire";
import { PriceCatalog, type RefreshResult } from "./pricing";

export const RETENTION_DAYS = 30;
export const RETENTION_MS = RETENTION_DAYS * 86_400_000;

const WINDOW_MS: Readonly<Record<UsageWindow, number>> = {
  "5h": 5 * 3_600_000,
  "24h": 24 * 3_600_000,
  "7d": 7 * 86_400_000,
  "30d": RETENTION_MS,
};

export function emptyTotals(): UsageTotals {
  return {
    requests: 0,
    failed: 0,
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    reasoning: 0,
    total: 0,
    cost: 0,
    unpriced: 0,
  };
}

function emptyWindows(): Record<UsageWindow, UsageTotals> {
  return {
    "5h": emptyTotals(),
    "24h": emptyTotals(),
    "7d": emptyTotals(),
    "30d": emptyTotals(),
  };
}

function totalsFromRow(row: Row): UsageTotals {
  return {
    requests: Number(row.requests ?? 0),
    failed: Number(row.failed ?? 0),
    input: Number(row.input ?? 0),
    output: Number(row.output ?? 0),
    cacheRead: Number(row.cache_read ?? 0),
    cacheWrite: Number(row.cache_write ?? 0),
    reasoning: Number(row.reasoning ?? 0),
    total: Number(row.total ?? 0),
    cost: Number(row.cost ?? 0),
    unpriced: Number(row.unpriced ?? 0),
  };
}

const SUM_COLS = `
  COUNT(*) AS requests,
  SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) AS failed,
  COALESCE(SUM(input), 0) AS input,
  COALESCE(SUM(output), 0) AS output,
  COALESCE(SUM(cache_read), 0) AS cache_read,
  COALESCE(SUM(cache_write), 0) AS cache_write,
  COALESCE(SUM(reasoning), 0) AS reasoning,
  COALESCE(SUM(total), 0) AS total,
  COALESCE(SUM(cost), 0) AS cost,
  SUM(CASE WHEN price_known = 0 THEN 1 ELSE 0 END) AS unpriced
`;

export class UsageLedger {
  readonly #store: Store;
  readonly #pricing: PriceCatalog;
  readonly #now: () => number;

  constructor(
    store: Store,
    options: {
      pricing: PriceCatalog;
      now?: (() => number) | undefined;
    },
  ) {
    this.#store = store;
    this.#pricing = options.pricing;
    this.#now = options.now ?? Date.now;
  }

  get pricing(): PriceCatalog {
    return this.#pricing;
  }

  pricingStatus(): UsagePricingStatus {
    return {
      models: this.#pricing.modelCount,
      updatedAt: this.#pricing.updatedAt,
    };
  }

  /** Delete usage rows older than 30 days. Does not affect 5h/24h/7d/30d windows. */
  prune(now = this.#now()): number {
    const cutoff = now - RETENTION_MS;
    return this.#store.run("DELETE FROM usage WHERE at < ?", cutoff).changes;
  }

  /** Rolling windows + per-model breakdown for every agent with rows in the retention window. */
  agents(now = this.#now()): AgentUsage[] {
    const cutoff30d = now - WINDOW_MS["30d"];
    const byAgent = new Map<string, AgentUsage>();
    const keyOf = (agentId: string | null): string =>
      agentId === null ? "\u0000null" : agentId;

    const ensure = (agentId: string | null): AgentUsage => {
      const k = keyOf(agentId);
      let entry = byAgent.get(k);
      if (entry === undefined) {
        entry = {
          agentId,
          windows: emptyWindows(),
          models: [],
        };
        byAgent.set(k, entry);
      }
      return entry;
    };

    for (const win of USAGE_WINDOWS) {
      const since = now - WINDOW_MS[win];
      const rows = this.#store.all<Row>(
        `SELECT agent_id, ${SUM_COLS} FROM usage WHERE at >= ? GROUP BY agent_id`,
        since,
      );
      for (const row of rows) {
        const agentId =
          typeof row.agent_id === "string" ? row.agent_id : null;
        ensure(agentId).windows[win] = totalsFromRow(row);
      }
    }

    const modelRows = this.#store.all<Row>(
      `SELECT agent_id, provider, model, ${SUM_COLS} FROM usage WHERE at >= ? GROUP BY agent_id, provider, model ORDER BY total DESC`,
      cutoff30d,
    );
    for (const row of modelRows) {
      const agentId = typeof row.agent_id === "string" ? row.agent_id : null;
      ensure(agentId).models.push({
        provider: String(row.provider ?? ""),
        model: String(row.model ?? ""),
        ...totalsFromRow(row),
      });
    }

    return [...byAgent.values()].sort(
      (a, b) => b.windows["30d"].total - a.windows["30d"].total,
    );
  }

  /** Daily totals in UTC (`YYYY-MM-DD`), oldest first, over the 30-day retention window. */
  days(now = this.#now()): DayUsage[] {
    const cutoff = now - RETENTION_MS;
    const rows = this.#store.all<Row>(
      `SELECT strftime('%Y-%m-%d', at / 1000, 'unixepoch') AS day, ${SUM_COLS}
       FROM usage
       WHERE at >= ?
       GROUP BY day
       ORDER BY day ASC`,
      cutoff,
    );
    return rows.map((row) => ({
      day: String(row.day ?? ""),
      ...totalsFromRow(row),
    }));
  }

  /** Rolling windows by provider/runtime over the 30-day retention window. */
  providers(now = this.#now()): ProviderUsage[] {
    const byProvider = new Map<string, ProviderUsage>();
    const ensure = (provider: string): ProviderUsage => {
      let entry = byProvider.get(provider);
      if (entry === undefined) {
        entry = { provider, windows: emptyWindows() };
        byProvider.set(provider, entry);
      }
      return entry;
    };

    for (const win of USAGE_WINDOWS) {
      const since = now - WINDOW_MS[win];
      const rows = this.#store.all<Row>(
        `SELECT provider, ${SUM_COLS} FROM usage WHERE at >= ? GROUP BY provider`,
        since,
      );
      for (const row of rows) {
        const provider = String(row.provider ?? "");
        ensure(provider).windows[win] = totalsFromRow(row);
      }
    }

    return [...byProvider.values()].sort(
      (a, b) => b.windows["30d"].total - a.windows["30d"].total,
    );
  }

  /** Per-model totals over the 30-day retention window, most tokens first. */
  models(now = this.#now()): ModelUsage[] {
    const cutoff = now - RETENTION_MS;
    const rows = this.#store.all<Row>(
      `SELECT provider, model, ${SUM_COLS}
       FROM usage
       WHERE at >= ?
       GROUP BY provider, model
       ORDER BY total DESC`,
      cutoff,
    );
    return rows.map((row) => ({
      provider: String(row.provider ?? ""),
      model: String(row.model ?? ""),
      ...totalsFromRow(row),
    }));
  }

  routines(): RoutineUsage[] {
    return [];
  }

  /** Aggregated usage for one conversation (direct or group chat). Null when no rows exist. */
  conversation(conversationId: string): ConversationUsage | null {
    const row = this.#store.get<Row>(
      `SELECT
        COUNT(*) AS requests,
        COALESCE(SUM(input), 0) AS input,
        COALESCE(SUM(output), 0) AS output,
        COALESCE(SUM(cache_read), 0) AS cache_read,
        COALESCE(SUM(cache_write), 0) AS cache_write,
        SUM(reasoning) AS reasoning,
        COALESCE(SUM(total), 0) AS total,
        SUM(CASE WHEN price_known = 1 THEN cost ELSE 0 END) AS cost,
        SUM(CASE WHEN price_known = 1 THEN 1 ELSE 0 END) AS priced,
        SUM(CASE WHEN price_known = 0 THEN 1 ELSE 0 END) AS unpriced
      FROM usage
      WHERE conversation_id = ?`,
      conversationId,
    );
    const requests = Number(row?.requests ?? 0);
    if (requests === 0) return null;
    const priced = Number(row?.priced ?? 0);
    return {
      conversationId,
      requests,
      input: Number(row?.input ?? 0),
      output: Number(row?.output ?? 0),
      cacheRead: Number(row?.cache_read ?? 0),
      cacheWrite: Number(row?.cache_write ?? 0),
      reasoning:
        typeof row?.reasoning === "number" ? row.reasoning : null,
      total: Number(row?.total ?? 0),
      cost: priced > 0 ? Number(row?.cost ?? 0) : null,
      unpriced: Number(row?.unpriced ?? 0),
    };
  }

  /** Publish the `usage` target and actions on `wire`. Returns a teardown function. */
  register(
    wire: Wire,
    options?: { timer?: boolean | undefined },
  ): () => void {
    const offs: Array<() => void> = [
      publish(wire, "usage", {
        agents: () => this.agents(),
        days: () => this.days(),
        providers: () => this.providers(),
        models: () => this.models(),
        routines: () => this.routines(),
        pricing: () => this.pricingStatus(),
      }),
      op(wire, "usage", "refreshPricing", async (): Promise<RefreshResult> => {
        const res = await this.#pricing.refresh(fetch, this.#now);
        wire.pushNow("usage");
        return res;
      }),
    ];

    let pruneTimer: ReturnType<typeof setInterval> | undefined;
    if (options?.timer !== false) {
      // Prune once on startup, then every hour.
      this.prune();
      pruneTimer = setInterval(() => {
        if (this.prune() > 0) wire.pushNow("usage");
      }, 60 * 60 * 1000);
      pruneTimer.unref();
    }

    return () => {
      if (pruneTimer !== undefined) clearInterval(pruneTimer);
      for (const off of offs) off();
    };
  }
}
