import type {
  BoardTaskView,
  CaptainOperationView,
  ConversationSummary,
  InteractionView,
  MemberStatus,
} from "@eta/client-contracts";
import { expect, test } from "nsh/test";
import {
  groupAttention,
  memberWorking,
  openReplies,
  sectionGroups,
  shownWhenFolded,
} from "../src/navigation/group-sections";

// The sidebar's groups under their sections: those that wait for the user, those with a member
// at work, and the rest in the chosen order. What puts a group where is what the host already
// says: the inbox, the tasks, Captain's operations, and each member's status.

const now = 1_700_000_000_000;

function group(
  id: string,
  name: string,
  extra: Partial<ConversationSummary> = {},
): ConversationSummary {
  return {
    id,
    projectId: "p-site",
    kind: "group",
    name,
    archived: false,
    stewardId: null,
    participants: [],
    lastSeq: 0,
    readSeq: 0,
    unread: 0,
    preview: "",
    lastMessageAt: now,
    createdAt: now,
    updatedAt: now,
    ...extra,
  };
}

const member = (agentId: string, status: MemberStatus) => ({
  agentId,
  sessionId: null,
  lastSeq: 0,
  status,
});

function question(
  id: string,
  conversationId: string | null,
  createdAt: number,
  status: InteractionView["status"] = "pending",
): InteractionView {
  return {
    id,
    sessionId: `s-${id}`,
    questionId: id,
    agentId: "ada",
    conversationId,
    replyId: null,
    prompt: id,
    options: ["Yes", "No"],
    multi: false,
    status,
    answer: null,
    revision: 1,
    createdAt,
    updatedAt: createdAt,
  };
}

function task(
  id: string,
  conversationId: string | null,
  extra: Partial<BoardTaskView> = {},
): BoardTaskView {
  return {
    id,
    number: Number(id.slice(1)),
    title: id,
    status: "todo",
    createdBy: { kind: "agent", agentId: "ada" },
    assigneeAgentId: "ada",
    conversationId,
    runStatus: null,
    comments: 0,
    createdAt: now,
    updatedAt: now,
    ...extra,
  };
}

function proposal(
  id: string,
  originConversationId: unknown,
  extra: Partial<CaptainOperationView> = {},
): CaptainOperationView {
  return {
    id,
    kind: "create_task",
    actorAgentId: "captain",
    requiresApproval: true,
    status: "pending",
    payload: { originConversationId },
    result: null,
    error: null,
    createdAt: now,
    updatedAt: now,
    ...extra,
  };
}

const names = (groups: ConversationSummary[]) => groups.map((one) => one.name);
const none = new Map();
const mode = ["recent", "az", "manual"] as const;

test("a group goes under what it needs: an answer, a member at work, or the rest", () => {
  const asking = group("asking", "Asking", { lastMessageAt: now - 90_000 });
  const running = group("running", "Running", {
    participants: [member("ada", "working")],
  });
  const quiet = group("quiet", "Quiet");
  const attention = groupAttention(
    [question("q1", "asking", now - 90_000)],
    [],
  );
  const sections = sectionGroups(
    [quiet, running, asking],
    "recent",
    [],
    attention,
  );
  expect(sections.map((section) => section.id)).toEqual([
    "waiting",
    "working",
    "other",
  ]);
  expect(names(sections[0].groups)).toEqual(["Asking"]);
  expect(names(sections[1].groups)).toEqual(["Running"]);
  expect(names(sections[2].groups)).toEqual(["Quiet"]);
});

test("what waits for the user is read from the inbox, the tasks and Captain's operations", () => {
  const attention = groupAttention(
    [
      question("q1", "a", now - 1000),
      question("q2", "a", now - 5000),
      // Answered ones wait for nobody, and one of a bare session is no group's.
      question("q3", "a", now, "answered"),
      question("q4", null, now),
    ],
    [
      task("t1", "b", { status: "in_review", updatedAt: now - 2000 }),
      // A blocked task waits for a decision only on a dependency that was cancelled.
      task("t2", "b", {
        status: "blocked",
        updatedAt: now - 3000,
        waitingOn: [
          {
            taskId: "t9",
            number: 9,
            title: "gone",
            status: "cancelled",
            state: "cancelled",
            via: null,
          },
        ],
      }),
      task("t2b", "b2", { status: "blocked", updatedAt: now - 3000 }),
      task("t3", "c", {
        status: "in_progress",
        runStatus: "running",
        runStartedAt: now - 4000,
      }),
      task("t4", "d", { status: "done", runStatus: "completed" }),
      task("t5", null, { status: "in_review" }),
    ],
    [
      proposal("op1", "a"),
      proposal("op2", "a", { status: "approved" }),
      proposal("op3", "e", { requiresApproval: false }),
      proposal("op4", undefined),
    ],
  );
  expect(attention.get("a")).toEqual({
    asks: { count: 3, newest: now },
  });
  expect(attention.get("b")).toEqual({
    reviews: { count: 2, newest: now - 2000 },
  });
  expect(attention.has("b2")).toBe(false);
  expect(attention.get("c")).toEqual({
    runs: { count: 1, newest: now - 4000 },
  });
  expect(attention.has("d")).toBe(false);
  expect(attention.has("e")).toBe(false);
  expect(attention.has("f")).toBe(false);
});

test("in the waiting section a question comes before a task to check, the newest first", () => {
  const asked = group("asked", "Asked");
  const askedLater = group("asked-later", "Asked later");
  const review = group("review", "Review");
  const reviewLater = group("review-later", "Review later");
  const attention = groupAttention(
    [
      question("q1", "asked", now - 50_000),
      question("q2", "asked-later", now - 10_000),
    ],
    [
      task("t1", "review", { status: "in_review", updatedAt: now - 40_000 }),
      task("t2", "review-later", {
        status: "in_review",
        updatedAt: now - 20_000,
      }),
    ],
  );
  const sections = sectionGroups(
    [review, askedLater, reviewLater, asked],
    "recent",
    [],
    attention,
  );
  expect(names(sections[0].groups)).toEqual([
    "Asked later",
    "Asked",
    "Review later",
    "Review",
  ]);
  expect(names(sections[1].groups)).toEqual([]);
  expect(names(sections[2].groups)).toEqual([]);
});

test("a group that waits for the user is under waiting while another member works", () => {
  const both = group("both", "Both", {
    participants: [member("ada", "working"), member("bo", "waiting_for_input")],
  });
  const sections = sectionGroups([both], "recent", [], none);
  expect(names(sections[0].groups)).toEqual(["Both"]);
  expect(names(sections[1].groups)).toEqual([]);
});

test("a member waiting for the user puts its group under waiting without the inbox", () => {
  const waiting = group("waiting", "Waiting", {
    participants: [member("ada", "waiting_for_input")],
    lastMessageAt: now - 60_000,
  });
  const asked = group("asked", "Asked");
  // The one with a question from the inbox is newer than the one whose word is older.
  const sections = sectionGroups(
    [waiting, asked],
    "recent",
    [],
    groupAttention([question("q1", "asked", now)], []),
  );
  expect(names(sections[0].groups)).toEqual(["Asked", "Waiting"]);
});

test("in the working section the one that last said something is first", () => {
  const older = group("older", "Older", {
    participants: [member("ada", "working")],
    lastMessageAt: now - 60_000,
    updatedAt: now - 60_000,
  });
  const newer = group("newer", "Newer", {
    participants: [member("ada", "queued")],
  });
  const byRun = group("by-run", "By run", {
    lastMessageAt: now - 120_000,
    updatedAt: now - 120_000,
  });
  const attention = groupAttention(
    [],
    [
      task("t1", "by-run", {
        status: "in_progress",
        runStatus: "starting",
        runStartedAt: now - 30_000,
      }),
    ],
  );
  const sections = sectionGroups(
    [older, byRun, newer],
    "recent",
    [],
    attention,
  );
  expect(names(sections[1].groups)).toEqual(["Newer", "By run", "Older"]);
  // A stopping reply is still at work; an idle member is not.
  const stopping = group("stopping", "Stopping", {
    participants: [member("ada", "stopping"), member("bo", "idle")],
  });
  const idle = group("idle", "Idle", { participants: [member("ada", "idle")] });
  const next = sectionGroups([stopping, idle], "recent", [], none);
  expect(names(next[1].groups)).toEqual(["Stopping"]);
  expect(names(next[2].groups)).toEqual(["Idle"]);
});

test("the other section reads in the chosen order", () => {
  const said = (minutesAgo: number) => ({
    lastMessageAt: now - minutesAgo * 60_000,
    updatedAt: now - minutesAgo * 60_000,
  });
  const launch = group("launch", "Launch", said(0));
  const pricing = group("pricing", "Pricing page", said(1));
  const docs = group("docs", "docs", said(2));
  const groups = [launch, pricing, docs];
  expect(names(sectionGroups(groups, "recent", [], none)[2].groups)).toEqual([
    "Launch",
    "Pricing page",
    "docs",
  ]);
  expect(names(sectionGroups(groups, "az", [], none)[2].groups)).toEqual([
    "docs",
    "Launch",
    "Pricing page",
  ]);
  expect(
    names(sectionGroups(groups, "manual", ["docs", "launch"], none)[2].groups),
  ).toEqual(["docs", "Launch", "Pricing page"]);
});

test("a member's status is read apart: a reply waiting for the user is open, not at work", () => {
  for (const status of [
    "queued",
    "working",
    "waiting_for_input",
    "stopping",
  ] as const)
    expect(
      openReplies(group("g", "G", { participants: [member("ada", status)] })),
    ).toBe(1);
  expect(
    openReplies(group("g", "G", { participants: [member("ada", "idle")] })),
  ).toBe(0);
  for (const status of ["queued", "working", "stopping"] as const)
    expect(memberWorking(status)).toBe(true);
  expect(memberWorking("waiting_for_input")).toBe(false);
  expect(memberWorking("idle")).toBe(false);
});

test("a folded section shows what is unread and the group that is open", () => {
  const read = group("read", "Read");
  const unread = group("unread", "Unread", { unread: 2 });
  expect(shownWhenFolded(read, "read")).toBe(true);
  expect(shownWhenFolded(read, "other")).toBe(false);
  expect(shownWhenFolded(unread, "other")).toBe(true);
});

test("every mode gives the same sections for a group nothing is said of", () => {
  const alone = group("alone", "Alone");
  for (const sort of mode) {
    const sections = sectionGroups([alone], sort, ["alone"], none);
    expect(sections.map((section) => section.id)).toEqual([
      "waiting",
      "working",
      "other",
    ]);
    expect(names(sections[2].groups)).toEqual(["Alone"]);
  }
});
