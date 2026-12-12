import type {
  BoardTaskView,
  InboxItemView,
  InteractionView,
} from "@eta/client-contracts";
import { expect, test } from "nsh/test";
import type { IslandRow } from "../src/services/island";
import {
  islandDoneDwell,
  islandFinished,
  islandRowCap,
  islandRowOpens,
  islandView,
} from "../src/services/island";

// The line at the top of the window (docs/DESIGN.md §17). What it says is a pure function of the
// host's own lists, so the rules are read here without a window: what waits comes before what
// runs, only things that wait for the person are counted, and a group lists a few and counts the
// rest.

const now = 1_000_000;

function task(
  number: number,
  status: BoardTaskView["status"],
  runStartedAt: number,
  extra: Partial<BoardTaskView> = {},
): BoardTaskView {
  return {
    id: `task-${number}`,
    number,
    title: `Task ${number}`,
    status,
    createdBy: { kind: "agent", agentId: "ada" },
    assigneeAgentId: null,
    conversationId: "chat-1",
    runStatus: status === "in_progress" ? "running" : null,
    runStartedAt,
    comments: 0,
    createdAt: 0,
    updatedAt: runStartedAt,
    ...extra,
  };
}

function row(
  id: string,
  kind: InboxItemView["kind"],
  extra: Partial<InboxItemView> = {},
): InboxItemView {
  return {
    id,
    taskId: `task-${id}`,
    kind,
    unread: true,
    archived: false,
    snoozeUntil: null,
    held: 0,
    woke: null,
    title: `Row ${id}`,
    number: 7,
    detail: "",
    status: null,
    actorAgentId: "ada",
    conversationId: "chat-1",
    messageId: null,
    at: now - 1_000,
    ...extra,
  };
}

function question(id: string): InteractionView {
  return {
    id,
    sessionId: "session-1",
    questionId: `q-${id}`,
    agentId: "ada",
    conversationId: "chat-1",
    replyId: null,
    prompt: `Which one, ${id}?`,
    options: ["a", "b"],
    multi: false,
    status: "pending",
    answer: null,
    revision: 1,
    createdAt: now - 500,
    updatedAt: now - 500,
  };
}

const idle = { questions: [], inbox: [], tasks: [], now };

test("nothing waits and nothing runs: the line is not drawn", () => {
  expect(islandView(idle)).toBeUndefined();
});

test("what waits on the person comes before what is being reviewed, and both before what runs", () => {
  const view = islandView({
    ...idle,
    questions: [question("q1")],
    inbox: [row("r1", "review"), row("r2", "blocked")],
    tasks: [task(11, "in_progress", now - 100)],
  });
  expect(view?.lead.phase).toBe("needs-you");
  // The question and the blocked row wait; the review row is its own group.
  expect(view?.groups.map((group) => [group.phase, group.count])).toEqual([
    ["needs-you", 2],
    ["review", 1],
    ["running", 1],
  ]);
  expect(view?.total).toBe(4);
  expect(view?.failed).toBe(false);
  // The question is asked first, then the inbox's row: a session held on an answer is the thing
  // that cannot wait.
  expect(view?.groups[0].rows.map((line) => line.title)).toEqual([
    "Which one, q1?",
    "Row r2",
  ]);
});

test("a run that failed is a cross and not only a colour", () => {
  expect(
    islandView({
      ...idle,
      inbox: [row("r1", "failed"), row("r2", "review")],
    })?.failed,
  ).toBe(true);
});

test("review alone leads over running, and running alone leads", () => {
  const review = islandView({ ...idle, inbox: [row("r1", "review")] });
  expect(review?.lead.phase).toBe("review");
  const running = islandView({
    ...idle,
    tasks: [task(11, "in_progress", now - 100)],
  });
  expect(running?.lead.phase).toBe("running");
});

test("a draft, a comment and a new task are news, not something waiting for the person", () => {
  const view = islandView({
    ...idle,
    inbox: [row("r1", "draft"), row("r2", "comment"), row("r3", "created")],
  });
  expect(view).toBeUndefined();
});

test("an archived row, a snoozed row and a task that is not running are not counted", () => {
  const view = islandView({
    ...idle,
    inbox: [
      row("r1", "review", { archived: true }),
      row("r2", "review", { snoozeUntil: now + 60_000 }),
    ],
    tasks: [task(11, "in_review", now - 100), task(12, "done", now - 200)],
  });
  expect(view).toBeUndefined();
});

test("a group lists a few rows and counts the rest", () => {
  const view = islandView({
    ...idle,
    inbox: [1, 2, 3, 4, 5].map((index) => row(`r${index}`, "review")),
  });
  expect(view?.groups[0].count).toBe(5);
  expect(view?.groups[0].rows.length).toBe(islandRowCap);
});

test("running tasks are listed newest run first", () => {
  const view = islandView({
    ...idle,
    tasks: [
      task(11, "in_progress", now - 900),
      task(12, "in_progress", now - 100),
      task(13, "in_progress", now - 500),
    ],
  });
  expect(view?.groups[0].rows.map((line) => line.number)).toEqual([
    "#12",
    "#13",
    "#11",
  ]);
});

test("a row that is a task's opens the task; a question with no task opens its chat", () => {
  const view = islandView({
    ...idle,
    questions: [question("q1")],
    inbox: [row("r1", "review")],
  });
  expect(view?.groups[0].rows[0]).toMatchObject({
    taskId: null,
    conversationId: "chat-1",
    // The reply the question was asked in, so the chat opens on the question and not above it.
    messageId: null,
  });
  expect(view?.groups[1].rows[0]).toMatchObject({
    taskId: "task-r1",
    number: "#7",
  });
});

test("a run that stops is one thing said, and a task that is gone is not", () => {
  const running = task(11, "in_progress", now - 100);
  const stopped = task(11, "in_review", now - 100);
  expect(islandFinished({ was: [running], tasks: [stopped], at: now })).toEqual(
    [
      {
        id: "done:task-11",
        number: "#11",
        title: "Task 11",
        taskId: "task-11",
        at: now,
      },
    ],
  );
  // Still running is not finished, and a task taken off the board after it stopped has nowhere
  // to send a press.
  expect(islandFinished({ was: [running], tasks: [running], at: now })).toEqual(
    [],
  );
  expect(islandFinished({ was: [running], tasks: [], at: now })).toEqual([]);
  expect(
    islandFinished({
      was: [running],
      tasks: [task(11, "in_review", now - 100, { archivedAt: now })],
      at: now,
    }),
  ).toEqual([]);
  // The task whose page is open says it stopped itself; the line over it would be the same news.
  expect(
    islandFinished({
      was: [running],
      tasks: [stopped],
      watching: "task-11",
      at: now,
    }),
  ).toEqual([]);
});

test("what just finished is said last, and leads when nothing else is there", () => {
  const done = [
    {
      id: "done:task-12",
      number: "#12",
      title: "Task 12",
      taskId: "task-12",
      at: now,
    },
  ];
  const both = islandView({
    ...idle,
    tasks: [task(11, "in_progress", now - 100)],
    done,
  });
  expect(both?.groups.map((group) => group.phase)).toEqual(["running", "done"]);
  expect(both?.lead.phase).toBe("running");
  // The line it is said for is the component's; the rule only knows what it was given.
  expect(islandDoneDwell).toBeGreaterThan(0);
  const only = islandView({ ...idle, done });
  expect(only?.lead.phase).toBe("done");
  expect(only?.groups[0].rows[0].kind).toBe("done");
});

test("a row with nowhere to go is said, not offered", () => {
  const line = (patch: Partial<IslandRow>): IslandRow => ({
    id: "row",
    kind: "review",
    title: "Row r1",
    number: "#7",
    taskId: "task-7",
    conversationId: "chat-1",
    messageId: null,
    ...patch,
  });
  expect(islandRowOpens(line({ taskId: null, conversationId: null }))).toBe(
    false,
  );
  expect(islandRowOpens(line({}))).toBe(true);
  // A question from a bare session: its chat is there, its task is not.
  expect(islandRowOpens(line({ taskId: null }))).toBe(true);
});

test("a task that waits on the person is said there, not said finished as well", () => {
  const done = [
    {
      id: "done:task-9",
      number: "#9",
      title: "Ship the island",
      taskId: "task-9",
      at: now,
    },
  ];
  // The same task has a row for review already: one line, and it is the one that asks something.
  const view = islandView({
    ...idle,
    inbox: [row("r1", "review", { taskId: "task-9" })],
    done,
  });
  expect(view?.groups.map((group) => group.phase)).toEqual(["review"]);
  expect(view?.total).toBe(1);
  // A different task finished: both are said.
  const both = islandView({
    ...idle,
    inbox: [row("r1", "review", { taskId: "task-9" })],
    done: [
      { ...done[0], id: "done:task-12", taskId: "task-12", number: "#12" },
    ],
  });
  expect(both?.groups.map((group) => group.phase)).toEqual(["review", "done"]);
});

test("a question's row carries the reply it was asked in", () => {
  const view = islandView({
    ...idle,
    questions: [{ ...question("q1"), replyId: "m-42" }],
  });
  expect(view?.groups[0].rows[0].messageId).toBe("m-42");
  // A row that opens a task instead carries nothing to land on.
  const review = islandView({ ...idle, inbox: [row("r1", "review")] });
  expect(review?.groups[0].rows[0].messageId).toBeNull();
});
