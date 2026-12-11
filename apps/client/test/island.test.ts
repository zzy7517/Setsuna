import type {
  BoardTaskView,
  InboxItemView,
  InteractionView,
} from "@eta/client-contracts";
import { expect, test } from "nsh/test";
import { islandRowCap, islandView } from "../src/services/island";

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
  });
  expect(view?.groups[1].rows[0]).toMatchObject({
    taskId: "task-r1",
    number: "#7",
  });
});
