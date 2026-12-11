/*
 * Model pricing catalog: USD per 1,000,000 tokens.
 *
 * Rules follow magpie's ledger (internal/catalog/catalog.go, MIT):
 * - Input, output, cache read, and cache write are priced separately.
 * - Anthropic 1-hour cache write defaults to 2× input when 5-minute cache write is present.
 * - Reasoning tokens are part of output and are never double-counted.
 * - Context-length tiers apply to the whole request based on prompt tokens (input + cacheRead + cacheWrite).
 * - Unknown models are never guessed or borrowed from neighbors: cost = 0, priceKnown = false.
 * - Provider-reported cost takes precedence when positive and finite.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

export const MODELS_DEV_URL = "https://models.dev/api.json";

export interface PriceTier {
  readonly above: number;
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
  readonly cacheWrite1h: number;
}

export interface ModelPrice {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
  readonly cacheWrite1h: number;
  readonly tiers?: readonly PriceTier[] | undefined;
}

export interface TokenCounts {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
  readonly cacheWrite1h?: number | undefined;
  /** Part of `output`; accepted for convenience and never added on top of `output`. */
  readonly reasoning?: number | undefined;
}

export interface PricedResult {
  readonly cost: number;
  readonly priceKnown: boolean;
}

/** Map oar runtime ids to their canonical models.dev provider id. */
const RUNTIME_PROVIDER_ALIAS: Readonly<Record<string, string>> = {
  claude: "anthropic",
  codex: "openai",
  gemini: "google",
  vibe: "mistral",
  mistral: "mistral",
  grok: "xai",
  qwen: "alibaba",
  deepseek: "deepseek",
};

function num(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0;
}

function pos(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0;
}

/** Fill Anthropic's 1-hour cache write rate (2× input) when a 5-minute write rate is present. */
export function withOneHourFor(modelId: string, price: ModelPrice): ModelPrice {
  if (
    price.cacheWrite <= 0 ||
    price.cacheWrite1h > 0 ||
    !modelId.toLowerCase().includes("claude")
  ) {
    return price;
  }
  const tiers = price.tiers?.map((t) =>
    t.cacheWrite1h > 0 ? t : { ...t, cacheWrite1h: 2 * t.input },
  );
  return {
    ...price,
    cacheWrite1h: 2 * price.input,
    ...(tiers === undefined ? {} : { tiers }),
  };
}

/** Select the flat rate for a request whose total prompt tokens are `promptTokens`. */
export function priceAt(price: ModelPrice, promptTokens: number): ModelPrice {
  let flat: ModelPrice = price;
  if (price.tiers !== undefined) {
    for (const t of price.tiers) {
      if (promptTokens > t.above) {
        flat = {
          input: t.input,
          output: t.output,
          cacheRead: t.cacheRead,
          cacheWrite: t.cacheWrite,
          cacheWrite1h: t.cacheWrite1h,
        };
      }
    }
  }
  return flat;
}

/** Compute USD cost for a single request. Reasoning is part of output and not added again. */
export function computeCost(price: ModelPrice, tokens: TokenCounts): number {
  const input = Math.max(0, tokens.input);
  const output = Math.max(0, tokens.output);
  const cacheRead = Math.max(0, tokens.cacheRead);
  const cacheWrite = Math.max(0, tokens.cacheWrite);
  const cacheWrite1h = Math.min(
    Math.max(tokens.cacheWrite1h ?? 0, 0),
    cacheWrite,
  );
  const f = priceAt(price, input + cacheRead + cacheWrite);
  const oneHour = f.cacheWrite1h > 0 ? f.cacheWrite1h : f.cacheWrite;
  return (
    (input * f.input +
      output * f.output +
      cacheRead * f.cacheRead +
      (cacheWrite - cacheWrite1h) * f.cacheWrite +
      cacheWrite1h * oneHour) /
    1e6
  );
}

interface RawCost {
  input?: unknown;
  output?: unknown;
  cache_read?: unknown;
  cache_write?: unknown;
  cache_write_1h?: unknown;
  context_over_200k?: RawCost;
  tiers?: Array<RawCost & { tier?: { type?: unknown; size?: unknown } }>;
}

function parseRawCost(modelId: string, raw: RawCost): ModelPrice | undefined {
  const input = num(raw.input);
  const output = num(raw.output);
  const cacheRead = num(raw.cache_read);
  const cacheWrite = num(raw.cache_write);
  const cacheWrite1h = num(raw.cache_write_1h);
  // A model with all-zero rates is either free or missing pricing; require at least one positive rate.
  if (input === 0 && output === 0 && cacheRead === 0 && cacheWrite === 0) {
    return undefined;
  }
  const tiers: PriceTier[] = [];
  if (Array.isArray(raw.tiers)) {
    for (const t of raw.tiers) {
      if (t?.tier?.type === "context" && pos(t.tier.size) > 0) {
        tiers.push({
          above: pos(t.tier.size),
          input: pos(t.input) || input,
          output: pos(t.output) || output,
          cacheRead: pos(t.cache_read) || cacheRead,
          cacheWrite: pos(t.cache_write) || cacheWrite,
          cacheWrite1h: pos(t.cache_write_1h) || cacheWrite1h,
        });
      }
    }
  } else if (
    raw.context_over_200k !== undefined &&
    typeof raw.context_over_200k === "object" &&
    raw.context_over_200k !== null
  ) {
    const t = raw.context_over_200k;
    tiers.push({
      above: 200_000,
      input: pos(t.input) || input,
      output: pos(t.output) || output,
      cacheRead: pos(t.cache_read) || cacheRead,
      cacheWrite: pos(t.cache_write) || cacheWrite,
      cacheWrite1h: pos(t.cache_write_1h) || cacheWrite1h,
    });
  }
  tiers.sort((a, b) => a.above - b.above);
  const base: ModelPrice = {
    input,
    output,
    cacheRead,
    cacheWrite,
    cacheWrite1h,
    ...(tiers.length > 0 ? { tiers } : {}),
  };
  return withOneHourFor(modelId, base);
}

export interface ParsedCatalog {
  /** Keyed by `${provider.toLowerCase()}/${model.toLowerCase()}`. */
  readonly byProviderModel: ReadonlyMap<string, ModelPrice>;
  /** Exact model id fallback (lowercased), populated with canonical providers first. */
  readonly byModel: ReadonlyMap<string, ModelPrice>;
  readonly count: number;
}

const CANONICAL_PROVIDERS = [
  "anthropic",
  "openai",
  "google",
  "deepseek",
  "mistral",
  "xai",
  "alibaba",
  "zhipuai",
  "zai",
];

/** Parse a `models.dev/api.json` object into lookup maps. */
export function parseModelsDevApi(raw: unknown): ParsedCatalog {
  const byProviderModel = new Map<string, ModelPrice>();
  const byModel = new Map<string, ModelPrice>();
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return { byProviderModel, byModel, count: 0 };
  }
  const entries = Object.entries(raw as Record<string, unknown>);
  // Process canonical providers first so `byModel` prefers first-party pricing over resellers.
  entries.sort(([a], [b]) => {
    const ia = CANONICAL_PROVIDERS.indexOf(a.toLowerCase());
    const ib = CANONICAL_PROVIDERS.indexOf(b.toLowerCase());
    if (ia >= 0 && ib >= 0) return ia - ib;
    if (ia >= 0) return -1;
    if (ib >= 0) return 1;
    return a.localeCompare(b);
  });

  for (const [providerId, providerVal] of entries) {
    if (
      providerVal === null ||
      typeof providerVal !== "object" ||
      !("models" in providerVal)
    ) {
      continue;
    }
    const models = (providerVal as { models?: unknown }).models;
    if (models === null || typeof models !== "object" || Array.isArray(models))
      continue;
    const pKey = providerId.toLowerCase();
    for (const [modelKey, modelVal] of Object.entries(
      models as Record<string, unknown>,
    )) {
      if (
        modelVal === null ||
        typeof modelVal !== "object" ||
        !("cost" in modelVal)
      ) {
        continue;
      }
      const rec = modelVal as Record<string, unknown>;
      const id = typeof rec.id === "string" ? rec.id : modelKey;
      const costRaw = rec.cost;
      if (costRaw === null || typeof costRaw !== "object") continue;
      const price = parseRawCost(id, costRaw as RawCost);
      if (price === undefined) continue;
      const mKey = id.toLowerCase();
      byProviderModel.set(`${pKey}/${mKey}`, price);
      if (!byModel.has(mKey)) byModel.set(mKey, price);
    }
  }
  return { byProviderModel, byModel, count: byProviderModel.size };
}

let cachedBundled: ParsedCatalog | undefined;

/** Load the bundled models.dev snapshot shipped with the host. */
export function loadBundledCatalog(): ParsedCatalog {
  if (cachedBundled !== undefined) return cachedBundled;
  const here = dirname(fileURLToPath(import.meta.url));
  const gzPath = join(here, "bundled-prices.json.gz");
  if (!existsSync(gzPath)) {
    cachedBundled = {
      byProviderModel: new Map(),
      byModel: new Map(),
      count: 0,
    };
    return cachedBundled;
  }
  const raw = JSON.parse(gunzipSync(readFileSync(gzPath)).toString("utf8"));
  cachedBundled = parseModelsDevApi(raw);
  return cachedBundled;
}

export interface RefreshResult {
  readonly ok: boolean;
  readonly models: number;
  readonly updatedAt: number | null;
  readonly error?: string | undefined;
}

/**
 * Host-side pricing catalog: starts from the bundled snapshot (plus any cached refresh in
 * `cachePath`), never touches the network unless `refresh()` is explicitly called.
 */
export class PriceCatalog {
  #catalog: ParsedCatalog;
  #updatedAt: number | null = null;
  readonly #cachePath: string | undefined;

  constructor(options?: {
    cachePath?: string | undefined;
    catalog?: ParsedCatalog | undefined;
  }) {
    this.#cachePath = options?.cachePath;
    this.#catalog = options?.catalog ?? loadBundledCatalog();
    if (
      options?.catalog === undefined &&
      this.#cachePath !== undefined &&
      existsSync(this.#cachePath)
    ) {
      try {
        const saved = JSON.parse(readFileSync(this.#cachePath, "utf8")) as {
          updatedAt?: unknown;
          data?: unknown;
        };
        const parsed = parseModelsDevApi(saved.data ?? saved);
        if (parsed.count > 0) {
          this.#catalog = parsed;
          this.#updatedAt =
            typeof saved.updatedAt === "number" ? saved.updatedAt : null;
        }
      } catch {
        // Corrupt cache: keep bundled snapshot.
      }
    }
  }

  get modelCount(): number {
    return this.#catalog.count;
  }

  get updatedAt(): number | null {
    return this.#updatedAt;
  }

  /**
   * Look up a model's price by `(provider, model)`. Exact match only; never guesses or borrows
   * a nearby model's price.
   */
  lookup(provider: string, model: string): ModelPrice | undefined {
    const cleanModel = model.trim();
    if (cleanModel === "" || cleanModel === "default") return undefined;

    // Strip a leading `provider:` prefix if present (e.g. `anthropic:claude-opus-5`).
    let p = provider.trim().toLowerCase();
    let m = cleanModel.toLowerCase();
    const colon = m.indexOf(":");
    if (colon > 0) {
      const prefix = m.slice(0, colon);
      const rest = m.slice(colon + 1);
      if (rest !== "") {
        if (p === "") p = prefix;
        m = rest;
      }
    }

    const mapped = RUNTIME_PROVIDER_ALIAS[p] ?? p;
    const direct =
      this.#catalog.byProviderModel.get(`${mapped}/${m}`) ??
      (mapped !== p
        ? this.#catalog.byProviderModel.get(`${p}/${m}`)
        : undefined);
    if (direct !== undefined) return direct;

    // Exact model ID match across providers (e.g. when provider is a gateway or custom runtime).
    return this.#catalog.byModel.get(m);
  }

  /** Price one usage row. Provider-reported cost wins when positive and finite. */
  price(
    provider: string,
    model: string,
    tokens: TokenCounts,
    reportedCost?: number | undefined,
  ): PricedResult {
    if (
      reportedCost !== undefined &&
      Number.isFinite(reportedCost) &&
      reportedCost > 0
    ) {
      return { cost: reportedCost, priceKnown: true };
    }
    const modelPrice = this.lookup(provider, model);
    if (modelPrice === undefined) {
      return { cost: 0, priceKnown: false };
    }
    return { cost: computeCost(modelPrice, tokens), priceKnown: true };
  }

  /** Refresh the catalog from models.dev. On failure, keeps the existing catalog intact. */
  async refresh(
    fetchImpl: typeof fetch = fetch,
    now: () => number = Date.now,
  ): Promise<RefreshResult> {
    try {
      const response = await fetchImpl(MODELS_DEV_URL, {
        headers: { Accept: "application/json" },
      });
      if (!response.ok) {
        return {
          ok: false,
          models: this.#catalog.count,
          updatedAt: this.#updatedAt,
          error: `HTTP ${response.status}`,
        };
      }
      const data: unknown = await response.json();
      const parsed = parseModelsDevApi(data);
      if (parsed.count === 0) {
        return {
          ok: false,
          models: this.#catalog.count,
          updatedAt: this.#updatedAt,
          error: "Catalog contained no priced models",
        };
      }
      const at = now();
      this.#catalog = parsed;
      this.#updatedAt = at;
      if (this.#cachePath !== undefined) {
        try {
          writeFileSync(
            this.#cachePath,
            JSON.stringify({ updatedAt: at, data }),
            "utf8",
          );
        } catch {
          // Non-fatal: in-memory catalog is still updated.
        }
      }
      return { ok: true, models: parsed.count, updatedAt: at };
    } catch (error) {
      return {
        ok: false,
        models: this.#catalog.count,
        updatedAt: this.#updatedAt,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }
}
