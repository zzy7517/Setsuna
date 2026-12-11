import type {
  BoardTaskView,
  InboxItemView,
  InteractionView,
} from "@eta/client-contracts";
import { selectRows } from "./inbox/order";

// The island (docs/DESIGN.md §17): the one line at the top of the window that says what the host
// is doing and whether any of it waits for the person. It keeps nothing of its own — it reads
// three things the host already sends (the questions agents asked, the inbox's open rows, and the
// tasks that are running) and puts them in one order.
//
// The shape is Cindy's agent notch, ported to what Yuki has: one leading state with its count, the
// other states beside it, and — opened — the few newest rows of each. Waiting comes before
// running, because a person who is being waited on is the thing they cannot get to by waiting.

/** The states the island speaks for, in the order it speaks for them. */
export const islandPhases = ["needs-you", "review", "running"] as const;
export type IslandPhase = (typeof islandPhases)[number];

/** What a row is, so the row can say it in its own word ("To review", "In progress"). */
export type IslandKind = "question" | "blocked" | "failed" | "review" | "task";

export interface IslandRow {
  id: string;
  kind: IslandKind;
  /** The task's title, or the question an agent asked. */
  title: string;
  /** The task's number as it is written (`#12`); empty when the row is not a task's. */
  number: string;
  taskId: string | null;
  conversationId: string | null;
}

export interface IslandGroup {
  phase: IslandPhase;
  /** Everything in the group; `rows` keeps only the newest few. */
  count: number;
  rows: IslandRow[];
}

export interface IslandView {
  /** The group the capsule speaks for: the first one with anything in it. */
  lead: IslandGroup;
  /** The groups with something in them, in precedence order. */
  groups: IslandGroup[];
  /** Everything the island counts. */
  total: number;
  /** Something in it failed, so its mark is a cross and not only a colour (DESIGN §9). */
  failed: boolean;
}

/** How many rows a group lists when the island is open; the rest are counted, not listed. */
export const islandRowCap = 3;

/** The capsule's own word for each state, in the number it is about. */
const phraseKeys = {
  "needs-you": "islandNeedsYou",
  review: "islandReview",
  running: "islandRunning",
} as const satisfies Record<IslandPhase, string>;

export function islandPhraseKey(phase: IslandPhase) {
  return phraseKeys[phase];
}

/** The heading a group goes by when the island is open. */
const groupKeys = {
  "needs-you": "islandWaitingOnYou",
  review: "islandForReview",
  running: "islandRunningNow",
} as const satisfies Record<IslandPhase, string>;

export function islandGroupKey(phase: IslandPhase) {
  return groupKeys[phase];
}

/** The word a row's kind goes by, in the inbox's own terms. */
const kindKeys = {
  question: "inboxKindQuestion",
  blocked: "inboxKindBlocked",
  failed: "inboxKindFailed",
  review: "inboxKindReview",
  task: "taskInProgress",
} as const satisfies Record<IslandKind, string>;

export function islandKindKey(kind: IslandKind) {
  return kindKeys[kind];
}

/** The inbox's own word for the kind, for the kinds the island counts; nothing otherwise. */
function islandKindOf(item: InboxItemView): IslandKind | undefined {
  switch (item.kind) {
    case "question":
    case "blocked":
    case "failed":
    case "review":
      return item.kind;
    default:
      // A draft, a comment and a new task are news, not something waiting for the person.
      return undefined;
  }
}

/** The task whose run started most recently first; the board's own order breaks the tie. */
function byRecentRun(a: BoardTaskView, b: BoardTaskView): number {
  const at = (task: BoardTaskView) => task.runStartedAt ?? task.updatedAt;
  return at(b) - at(a) || b.number - a.number;
}

function questionRow(question: InteractionView): IslandRow {
  return {
    id: `question:${question.id}`,
    kind: "question",
    title: question.prompt,
    number: "",
    taskId: null,
    conversationId: question.conversationId,
  };
}

/**
 * What the island says, or nothing at all when the host has nothing to say (nothing waits and
 * nothing runs, and the line is not drawn).
 *
 * `questions` is `host.pending()`, `inbox` the inbox's stored rows, `tasks` the board's. A row the
 * person archived or snoozed, or one that is only news, is not counted.
 */
export function islandView(input: {
  questions: readonly InteractionView[];
  inbox: readonly InboxItemView[];
  tasks: readonly BoardTaskView[];
  now: number;
}): IslandView | undefined {
  const asked = input.questions.map(questionRow);
  const open = selectRows({
    items: input.inbox,
    view: "open",
    now: input.now,
  }).flatMap((item) => {
    const kind = islandKindOf(item);
    if (!kind) return [];
    return [
      {
        id: `inbox:${item.id}`,
        kind,
        title: item.title,
        number: item.number === null ? "" : `#${item.number}`,
        taskId: item.taskId,
        conversationId: item.conversationId,
      } satisfies IslandRow,
    ];
  });
  const waiting = [...asked, ...open.filter((row) => row.kind !== "review")];
  const reviewing = open.filter((row) => row.kind === "review");
  const running = input.tasks
    .filter((task) => task.status === "in_progress" && !task.archivedAt)
    .sort(byRecentRun)
    .map(
      (task) =>
        ({
          id: `task:${task.id}`,
          kind: "task",
          title: task.title,
          number: `#${task.number}`,
          taskId: task.id,
          conversationId: task.conversationId,
        }) satisfies IslandRow,
    );
  const groups: IslandGroup[] = [];
  const add = (phase: IslandPhase, rows: readonly IslandRow[]) => {
    if (!rows.length) return;
    groups.push({
      phase,
      count: rows.length,
      rows: rows.slice(0, islandRowCap),
    });
  };
  add("needs-you", waiting);
  add("review", reviewing);
  add("running", running);
  const [lead] = groups;
  if (!lead) return undefined;
  return {
    lead,
    groups,
    total: groups.reduce((sum, group) => sum + group.count, 0),
    failed: waiting.some((row) => row.kind === "failed"),
  };
}
