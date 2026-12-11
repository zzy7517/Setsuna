import type { InboxItemKind, InboxItemView } from "@eta/client-contracts";

/** Which list a row belongs to. Filtering happens after this. */
export type InboxListView = "open" | "archived" | "snoozed";

/** Facts the inbox row itself does not carry. */
export interface InboxFacts {
  projectId: string | null;
  /** An agent is running or queued on this task. */
  agentBusy: boolean;
}

export interface ChoiceFilter<T extends string> {
  values: readonly T[];
  /** `true` keeps rows whose value is not in `values`. */
  negate: boolean;
}

export interface InboxQuery {
  unread: boolean;
  kinds: ChoiceFilter<InboxItemKind> | null;
  /** An agent id, or `"system"` when the row has no actor. */
  from: ChoiceFilter<string> | null;
  received: "today" | "7d" | "30d" | null;
  status: ChoiceFilter<string> | null;
  /** A project id, or `"none"`. */
  project: ChoiceFilter<string> | null;
  /** `"idle"` hides tasks whose agent is running or queued. Not offered on the archived view. */
  agent: "running" | "idle" | null;
}

export const emptyInboxQuery = (): InboxQuery => ({
  unread: false,
  kinds: null,
  from: null,
  received: null,
  status: null,
  project: null,
  agent: null,
});

const DAY = 24 * 60 * 60 * 1000;

/** When the row should sort: the host's `surfacedAt`, or `at` on a host that does not send it. */
export function rowTime(item: InboxItemView): number {
  return typeof item.surfacedAt === "number" ? item.surfacedAt : item.at;
}

/** Newest first. Equal times fall back to `at`, then id, so the order is stable. */
export function compareInboxRows(a: InboxItemView, b: InboxItemView): number {
  const bySurface = rowTime(b) - rowTime(a);
  if (bySurface !== 0) return bySurface;
  const byAt = b.at - a.at;
  if (byAt !== 0) return byAt;
  if (a.id < b.id) return -1;
  if (a.id > b.id) return 1;
  return 0;
}

export function sortInboxRows(
  items: readonly InboxItemView[],
): InboxItemView[] {
  return [...items].sort(compareInboxRows);
}

export function isSnoozed(item: InboxItemView, now: number): boolean {
  return item.snoozeUntil !== null && item.snoozeUntil > now;
}

export function inInboxView(
  item: InboxItemView,
  view: InboxListView,
  now: number,
): boolean {
  if (view === "archived") return item.archived;
  if (view === "snoozed") return !item.archived && isSnoozed(item, now);
  return !item.archived && !isSnoozed(item, now);
}

function actorKey(item: InboxItemView): string {
  return item.actorAgentId ?? "system";
}

function projectKey(facts: InboxFacts | undefined): string {
  return facts?.projectId ? facts.projectId : "none";
}

function startOfLocalDay(now: number): number {
  const date = new Date(now);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

function receivedSince(
  item: InboxItemView,
  received: InboxQuery["received"],
  now: number,
): boolean {
  if (received === null) return true;
  const at = rowTime(item);
  if (received === "today") return at >= startOfLocalDay(now);
  if (received === "7d") return at >= now - 7 * DAY;
  return at >= now - 30 * DAY;
}

function matchesChoice<T extends string>(
  value: T | null,
  choice: ChoiceFilter<T> | null,
): boolean {
  if (choice === null || choice.values.length === 0) return true;
  if (value === null) return choice.negate;
  const hit = choice.values.includes(value);
  return choice.negate ? !hit : hit;
}

/**
 * Whether a row passes the query. `agent` is ignored on the archived view.
 * A pinned row stays even when unread or idle would hide it.
 */
export function matchesQuery(
  item: InboxItemView,
  facts: InboxFacts | undefined,
  query: InboxQuery,
  view: InboxListView,
  now: number,
  pinned = false,
): boolean {
  if (query.unread && !item.unread && !pinned) return false;
  if (!matchesChoice(item.kind, query.kinds)) return false;
  if (!matchesChoice(actorKey(item), query.from)) return false;
  if (!receivedSince(item, query.received, now)) return false;
  if (query.status !== null && !matchesChoice(item.status, query.status))
    return false;
  if (
    query.project !== null &&
    !matchesChoice(projectKey(facts), query.project)
  )
    return false;
  if (view !== "archived" && query.agent !== null && !pinned) {
    const busy = facts?.agentBusy === true;
    if (query.agent === "running" && !busy) return false;
    if (query.agent === "idle" && busy) return false;
  }
  return true;
}

export function activeConditionCount(
  query: InboxQuery,
  view: InboxListView,
): number {
  let count = 0;
  if (query.unread) count += 1;
  if (query.kinds && query.kinds.values.length > 0) count += 1;
  if (query.from && query.from.values.length > 0) count += 1;
  if (query.received) count += 1;
  if (query.status && query.status.values.length > 0) count += 1;
  if (query.project && query.project.values.length > 0) count += 1;
  if (view !== "archived" && query.agent) count += 1;
  return count;
}

export interface SelectRowsInput {
  items: readonly InboxItemView[];
  facts?: ReadonlyMap<string, InboxFacts>;
  view: InboxListView;
  query?: InboxQuery;
  now: number;
  /** Opened under Unread or Idle, kept until the selection moves. */
  pinned?: readonly string[];
}

/** The rows of one view, newest first, after the query. */
export function selectRows(input: SelectRowsInput): InboxItemView[] {
  const query = input.query ?? emptyInboxQuery();
  const pinned = new Set(input.pinned ?? []);
  return sortInboxRows(
    input.items.filter((item) => {
      if (!inInboxView(item, input.view, input.now)) return false;
      return matchesQuery(
        item,
        input.facts?.get(item.id),
        query,
        input.view,
        input.now,
        pinned.has(item.id),
      );
    }),
  );
}

/** Why a watched row is no longer in the list. Null when it still belongs. */
export type LeaveReason = "archived" | "snoozed" | "filter";

export function leaveReason(
  item: InboxItemView,
  facts: InboxFacts | undefined,
  view: InboxListView,
  query: InboxQuery,
  now: number,
  pinned = false,
): LeaveReason | null {
  if (view === "open" && item.archived) return "archived";
  if (view === "open" && isSnoozed(item, now)) return "snoozed";
  if (view === "archived" && !item.archived) return "filter";
  if (view === "snoozed" && (item.archived || !isSnoozed(item, now)))
    return item.archived ? "archived" : "filter";
  if (!matchesQuery(item, facts, query, view, now, pinned)) return "filter";
  return null;
}

/**
 * The row under `current` (the older one), or the one above it when `current` was last.
 * Undefined when `current` is missing or the list has nothing else.
 */
export function nextInboxId(
  ids: readonly string[],
  current: string,
): string | undefined {
  const index = ids.indexOf(current);
  if (index < 0) return undefined;
  return ids[index + 1] ?? ids[index - 1];
}

export type FacetField =
  | "kinds"
  | "from"
  | "status"
  | "project"
  | "received"
  | "agent";

function withoutField(query: InboxQuery, field: FacetField): InboxQuery {
  if (field === "kinds") return { ...query, kinds: null };
  if (field === "from") return { ...query, from: null };
  if (field === "status") return { ...query, status: null };
  if (field === "project") return { ...query, project: null };
  if (field === "received") return { ...query, received: null };
  return { ...query, agent: null };
}

/**
 * How many rows in this view would show if `field` were not filtering.
 * The other active filters still apply. The field's own choice does not.
 */
export function facetCount(
  items: readonly InboxItemView[],
  facts: ReadonlyMap<string, InboxFacts> | undefined,
  view: InboxListView,
  query: InboxQuery,
  field: FacetField,
  now: number,
  match: (item: InboxItemView, facts: InboxFacts | undefined) => boolean,
): number {
  const rest = withoutField(query, field);
  let count = 0;
  for (const item of items) {
    if (!inInboxView(item, view, now)) continue;
    const rowFacts = facts?.get(item.id);
    if (!matchesQuery(item, rowFacts, rest, view, now)) continue;
    if (match(item, rowFacts)) count += 1;
  }
  return count;
}
