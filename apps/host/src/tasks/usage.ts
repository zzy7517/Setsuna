/*
 * Task-level usage aggregation: `tasks.usage`, `tasks.<id>.usage`, and `BoardTaskView.usage` /
 * `usageWithSubtasks`.
 */
import type {
  TaskModelUsage,
  TaskRunStatus,
  TaskRunUsage,
  TaskTokenTotals,
  TaskUsageBrief,
  TaskUsageView,
} from "@eta/client-contracts";
import type { Row, Store } from "../store";

interface RunRow {
  id: string;
  task_id: string;
  agent_id: string | null;
  executor_id: string | null;
  status: TaskRunStatus;
  session_id: string | null;
  started_at: number | null;
  finished_at: number | null;
  created_at: number;
}

interface UsageRow {
  session_id: string;
  at: number;
  provider: string;
  model: string;
  input: number;
  output: number;
  cache_read: number;
  cache_write: number;
  reasoning: number | null;
  total: number;
  cost: number;
  price_known: number;
}

function addTokens(
  acc: TaskTokenTotals | null,
  row: UsageRow,
): TaskTokenTotals {
  const input = (acc?.input ?? 0) + row.input;
  const output = (acc?.output ?? 0) + row.output;
  const cacheRead = (acc?.cacheRead ?? 0) + row.cache_read;
  const cacheWrite = (acc?.cacheWrite ?? 0) + row.cache_write;
  const reasoning =
    row.reasoning !== null
      ? (acc?.reasoning ?? 0) + row.reasoning
      : (acc?.reasoning ?? null);
  const total = (acc?.total ?? 0) + row.total;
  const pricedBefore = acc?.cost !== undefined && acc.cost !== null;
  const cost =
    row.price_known === 1
      ? (acc?.cost ?? 0) + row.cost
      : pricedBefore
        ? acc!.cost!
        : null;
  const unpriced = (acc?.unpriced ?? 0) + (row.price_known === 0 ? 1 : 0);
  return {
    input,
    output,
    cacheRead,
    cacheWrite,
    reasoning,
    total,
    cost,
    unpriced,
  };
}

/** Return `[taskId, ...allDescendantIds]` when `includeSubtasks` is true, else `[taskId]`. */
export function taskTreeIds(
  store: Store,
  taskId: string,
  includeSubtasks: boolean,
): string[] {
  if (!includeSubtasks) return [taskId];
  const rows = store.all<Row>(
    `WITH RECURSIVE tree(id) AS (
      SELECT id FROM task WHERE id = ?
      UNION ALL
      SELECT t.id FROM task t JOIN tree ON t.parent_id = tree.id
    )
    SELECT id FROM tree`,
    taskId,
  );
  return rows.map((r) => String(r.id));
}

/** Return `[taskId, parentId, grandparentId, ...]` for pushing updates up the tree. */
export function taskAncestorIds(store: Store, taskId: string): string[] {
  const rows = store.all<Row>(
    `WITH RECURSIVE anc(id, parent_id) AS (
      SELECT id, parent_id FROM task WHERE id = ?
      UNION ALL
      SELECT t.id, t.parent_id FROM task t JOIN anc ON t.id = anc.parent_id
    )
    SELECT id FROM anc`,
    taskId,
  );
  return rows.map((r) => String(r.id));
}

function loadRunsAndUsage(
  store: Store,
  taskIds: string[],
): { runs: RunRow[]; usageRows: UsageRow[] } {
  if (taskIds.length === 0) return { runs: [], usageRows: [] };
  const placeholders = taskIds.map(() => "?").join(", ");
  const runs = store.all<Row>(
    `SELECT r.id, r.task_id, r.agent_id, t.assignee_agent AS executor_id,
            r.status, r.session_id, r.started_at, r.finished_at, r.created_at
     FROM task_run r
     JOIN task t ON t.id = r.task_id
     WHERE r.task_id IN (${placeholders}) AND r.session_id IS NOT NULL
     ORDER BY r.created_at ASC, r.id ASC`,
    ...taskIds,
  ) as unknown as RunRow[];

  const sessionIds = [
    ...new Set(
      runs
        .map((r) => r.session_id)
        .filter((s): s is string => typeof s === "string" && s !== ""),
    ),
  ];
  if (sessionIds.length === 0) return { runs, usageRows: [] };

  const sPlaceholders = sessionIds.map(() => "?").join(", ");
  const rawUsage = store.all<Row>(
    `SELECT session_id, at, provider, model,
            COALESCE(input, 0) AS input,
            COALESCE(output, 0) AS output,
            COALESCE(cache_read, 0) AS cache_read,
            COALESCE(cache_write, 0) AS cache_write,
            reasoning,
            COALESCE(total, 0) AS total,
            COALESCE(cost, 0) AS cost,
            COALESCE(price_known, 0) AS price_known
     FROM usage
     WHERE session_id IN (${sPlaceholders})
     ORDER BY at ASC, id ASC`,
    ...sessionIds,
  );
  const usageRows: UsageRow[] = rawUsage.map((r) => ({
    session_id: String(r.session_id),
    at: Number(r.at),
    provider: String(r.provider ?? ""),
    model: String(r.model ?? ""),
    input: Number(r.input ?? 0),
    output: Number(r.output ?? 0),
    cache_read: Number(r.cache_read ?? 0),
    cache_write: Number(r.cache_write ?? 0),
    reasoning: typeof r.reasoning === "number" ? r.reasoning : null,
    total: Number(r.total ?? 0),
    cost: Number(r.cost ?? 0),
    price_known: Number(r.price_known ?? 0),
  }));
  return { runs, usageRows };
}

/** Partition usage rows of a shared session across runs by time window so nothing is double-counted. */
function usageForRuns(
  runs: RunRow[],
  usageRows: UsageRow[],
): Map<string, UsageRow[]> {
  const bySession = new Map<string, RunRow[]>();
  for (const r of runs) {
    if (r.session_id === null) continue;
    const list = bySession.get(r.session_id) ?? [];
    list.push(r);
    bySession.set(r.session_id, list);
  }
  const result = new Map<string, UsageRow[]>();
  for (const r of runs) result.set(r.id, []);

  for (const row of usageRows) {
    const sRuns = bySession.get(row.session_id);
    if (sRuns === undefined || sRuns.length === 0) continue;
    if (sRuns.length === 1) {
      result.get(sRuns[0]!.id)!.push(row);
      continue;
    }
    // Find the run whose window contains `row.at`, falling back to the last run that started before `row.at`.
    let matched: RunRow | undefined;
    for (const r of sRuns) {
      const start = r.started_at ?? r.created_at;
      const end = r.finished_at ?? Number.POSITIVE_INFINITY;
      if (row.at >= start && row.at <= end) {
        matched = r;
        break;
      }
    }
    if (matched === undefined) {
      // Nothing in a window: the latest run that had already started, or the first run when
      // the row is from before any of them. Starting from the last run put that early row
      // on the last run, because the loop never moved off it.
      matched = sRuns[0]!;
      for (const r of sRuns) {
        if ((r.started_at ?? r.created_at) <= row.at) matched = r;
      }
    }
    result.get(matched.id)!.push(row);
  }
  return result;
}

export function computeTaskUsage(
  store: Store,
  taskId: string,
  includeSubtasks = false,
): TaskUsageView {
  const taskIds = taskTreeIds(store, taskId, includeSubtasks);
  const { runs, usageRows } = loadRunsAndUsage(store, taskIds);
  const byRun = usageForRuns(runs, usageRows);

  let totalsTokens: TaskTokenTotals | null = null;
  let runsWithoutData = 0;

  const modelMap = new Map<
    string,
    {
      provider: string;
      model: string;
      tokens: TaskTokenTotals | null;
      runIds: Set<string>;
    }
  >();

  const runViews: TaskRunUsage[] = [];

  for (const run of runs) {
    const rows = byRun.get(run.id) ?? [];
    let runTokens: TaskTokenTotals | null = null;
    const runModels = new Map<
      string,
      { provider: string; model: string; tokens: TaskTokenTotals | null }
    >();

    for (const row of rows) {
      runTokens = addTokens(runTokens, row);
      totalsTokens = addTokens(totalsTokens, row);

      const mk = `${row.provider}\u0000${row.model}`;
      const rm = runModels.get(mk) ?? {
        provider: row.provider,
        model: row.model,
        tokens: null,
      };
      rm.tokens = addTokens(rm.tokens, row);
      runModels.set(mk, rm);

      const gm = modelMap.get(mk) ?? {
        provider: row.provider,
        model: row.model,
        tokens: null,
        runIds: new Set<string>(),
      };
      gm.tokens = addTokens(gm.tokens, row);
      gm.runIds.add(run.id);
      modelMap.set(mk, gm);
    }

    if (runTokens === null) runsWithoutData += 1;

    const mentioned = run.agent_id !== null;
    runViews.push({
      runId: run.id,
      taskId: run.task_id,
      agentId: mentioned ? run.agent_id : run.executor_id,
      mentioned,
      status: run.status,
      startedAt: run.started_at,
      finishedAt: run.finished_at,
      tokens: runTokens,
      models: [...runModels.values()].sort(
        (a, b) => (b.tokens?.total ?? 0) - (a.tokens?.total ?? 0),
      ),
    });
  }

  const models: TaskModelUsage[] = [...modelMap.values()]
    .map((m) => ({
      provider: m.provider,
      model: m.model,
      tokens: m.tokens,
      runs: m.runIds.size,
      runsWithoutData: 0,
    }))
    .sort((a, b) => (b.tokens?.total ?? 0) - (a.tokens?.total ?? 0));

  return {
    taskId,
    includesSubtasks: includeSubtasks,
    taskIds,
    totals: {
      tokens: totalsTokens,
      runs: runs.length,
      runsWithoutData,
    },
    models,
    runs: runViews,
  };
}

export function computeTaskUsageBrief(
  store: Store,
  taskId: string,
  includeSubtasks = false,
): TaskUsageBrief | null {
  const view = computeTaskUsage(store, taskId, includeSubtasks);
  if (view.totals.runs === 0) return null;
  const activeRun = store.get<Row>(
    `SELECT session_id FROM task_run
     WHERE task_id IN (${view.taskIds.map(() => "?").join(", ")})
       AND status IN ('starting', 'running')
       AND session_id IS NOT NULL
     ORDER BY created_at DESC LIMIT 1`,
    ...view.taskIds,
  );
  return {
    tokens: view.totals.tokens,
    model: view.models[0]?.model ?? null,
    models: view.models.length,
    runs: view.totals.runs,
    runsWithoutData: view.totals.runsWithoutData,
    liveSessionId:
      typeof activeRun?.session_id === "string" ? activeRun.session_id : null,
  };
}
