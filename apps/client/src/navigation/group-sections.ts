import type {
  BoardTaskView,
  CaptainOperationView,
  ConversationSummary,
  InteractionView,
  MemberStatus,
} from "@eta/client-contracts";
import { taskNeedsAttention } from "../pages/tasks/status";
import { activityOf, arrangeGroups, compareGroupNames } from "./group-sort";
import type { GroupSortMode } from "./group-sort";

/**
 * The sections the sidebar lists groups under, the one that most needs the user first: groups
 * that wait for an answer, groups with a member at work, and the rest (the archived ones fold at
 * the bottom, outside these). A pure function of what the host already says, like `./group-sort`,
 * so the rules can be read and tested without a device.
 */
export const groupSectionIds = ["waiting", "working", "other"] as const;
export type GroupSectionId = (typeof groupSectionIds)[number];

/** The sections the list can fold: the three above, and the archived groups at its foot. */
export type GroupSectionName = GroupSectionId | "archived";

/**
 * What the host says of one group, by what waits for the user there and what runs. Each is a
 * count and the moment of the newest, which orders the section.
 */
export interface GroupAttention {
  /** Questions waiting for an answer: an agent's `ask_user`, an approval, a Captain proposal. */
  asks?: { count: number; newest: number };
  /** Tasks of the group waiting to be checked, or for a decision on a cancelled dependency. */
  reviews?: { count: number; newest: number };
  /** Runs of the group's tasks in flight. */
  runs?: { count: number; newest: number };
}

export type GroupAttentionMap = ReadonlyMap<string, GroupAttention>;

/** A reply in flight in the conversation, before it ends: the member is at work, or waits for
 * the user while its reply stands open. */
export function replyInFlight(status: MemberStatus): boolean {
  return (
    status === "queued" ||
    status === "working" ||
    status === "waiting_for_input" ||
    status === "stopping"
  );
}

/** A member at work in the conversation: a reply running or about to, not one waiting on the user. */
export function memberWorking(status: MemberStatus): boolean {
  return status === "queued" || status === "working" || status === "stopping";
}

/** How many of the group's replies stand open (`ArchiveGroup` says so before archiving). */
export function openReplies(group: ConversationSummary): number {
  return group.participants.filter((member) => replyInFlight(member.status))
    .length;
}

/**
 * What waits or runs in each group, from the inbox, the tasks and Captain's operations: a
 * question by the conversation it was asked in, a task by the one it is discussed in (as the
 * Pending page reads them), a proposal by the one it came from. A question of a bare session
 * (no conversation) and an unlinked task belong to no group, so they are not counted here.
 */
export function groupAttention(
  pending: readonly InteractionView[],
  tasks: readonly BoardTaskView[],
  operations: readonly CaptainOperationView[] = [],
): GroupAttentionMap {
  const map = new Map<string, GroupAttention>();
  const note = (id: string, kind: "asks" | "reviews" | "runs", at: number) => {
    const had = map.get(id)?.[kind];
    map.set(id, {
      ...map.get(id),
      [kind]: {
        count: (had?.count ?? 0) + 1,
        newest: Math.max(had?.newest ?? 0, at),
      },
    });
  };
  for (const item of pending)
    if (item.status === "pending" && item.conversationId)
      note(item.conversationId, "asks", item.createdAt);
  for (const operation of operations) {
    const origin = operation.payload.originConversationId;
    if (
      operation.requiresApproval &&
      operation.status === "pending" &&
      typeof origin === "string"
    )
      note(origin, "asks", operation.createdAt);
  }
  for (const task of tasks) {
    if (!task.conversationId) continue;
    if (taskNeedsAttention(task))
      note(task.conversationId, "reviews", task.updatedAt);
    else if (
      task.runStatus === "queued" ||
      task.runStatus === "starting" ||
      task.runStatus === "running"
    )
      note(task.conversationId, "runs", task.runStartedAt ?? task.updatedAt);
  }
  return map;
}

export interface GroupSection {
  id: GroupSectionId;
  groups: ConversationSummary[];
}

/** A group placed in a section, with what orders it there: its tier in the section (a question
 * over a task to check), and the moment of the newest thing that put it there. */
interface Placed {
  group: ConversationSummary;
  tier: number;
  at: number;
}

const byRank = (a: Placed, b: Placed) =>
  b.tier - a.tier ||
  b.at - a.at ||
  compareGroupNames(a.group.name, b.group.name) ||
  a.group.id.localeCompare(b.group.id);

/**
 * The groups under their sections. Those that wait for the user come first, a group with a
 * question before one with a task to check, and within each the newest first (as the inbox
 * lists its questions); then those with a member at work, the one that last said something first;
 * the rest read in the order `mode` says. A group that waits for the user is there even while
 * another of its members works: the answer is what it needs.
 *
 * A member whose reply waits for the user (`waiting_for_input`) puts its group under "waiting"
 * even when the inbox is not followed (a host without it); its newest word orders it.
 */
export function sectionGroups(
  groups: readonly ConversationSummary[],
  mode: GroupSortMode,
  order: readonly string[],
  attention: GroupAttentionMap,
): GroupSection[] {
  const waiting: Placed[] = [];
  const working: Placed[] = [];
  const other: ConversationSummary[] = [];
  for (const group of groups) {
    const said = attention.get(group.id);
    const asks =
      said?.asks ??
      (group.participants.some(
        (member) => member.status === "waiting_for_input",
      )
        ? { count: 1, newest: activityOf(group) }
        : undefined);
    if (asks) waiting.push({ group, tier: 2, at: asks.newest });
    else if (said?.reviews)
      waiting.push({ group, tier: 1, at: said.reviews.newest });
    else if (
      group.participants.some((member) => memberWorking(member.status)) ||
      said?.runs
    )
      working.push({
        group,
        tier: 0,
        at: Math.max(activityOf(group), said?.runs?.newest ?? 0),
      });
    else other.push(group);
  }
  waiting.sort(byRank);
  working.sort(byRank);
  return [
    { id: "waiting", groups: waiting.map((place) => place.group) },
    { id: "working", groups: working.map((place) => place.group) },
    { id: "other", groups: arrangeGroups(other, mode, order) },
  ];
}

/**
 * Whether a folded section still shows `group`: what is unread, and the group that is open. The
 * rest of a folded section is its header's count, not rows (Cindy's task sidebar does the same).
 */
export function shownWhenFolded(
  group: ConversationSummary,
  selected: string,
): boolean {
  return group.unread > 0 || group.id === selected;
}
