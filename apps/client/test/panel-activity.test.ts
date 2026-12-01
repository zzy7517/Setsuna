import type {
  BoardTaskView,
  MessageView,
  TaskActivityView,
  TaskRunView,
} from "@eta/client-contracts";
import { expect, test } from "nsh/test";
import {
  durationText,
  groupActivity,
  joinNames,
} from "../src/pages/chat/panel-activity";

// The activity of a group, read off its rows and its tasks (docs/DESIGN.md §2, the panel's
// Activity tab): who began and ended a turn, what became of a task.

const minute = 60_000;
const t0 = Date.UTC(2026, 11, 2, 9, 0);

const row = (
  id: string,
  status: MessageView["status"],
  createdAt: number,
  updatedAt = createdAt,
  extra: Partial<MessageView> = {},
): MessageView => ({
  id,
  conversationId: "group",
  seq: 1,
  kind: "message",
  author: "agent",
  agentId: "ada",
  text: "",
  thinking: "",
  status,
  revision: 1,
  mentions: [],
  rootMessageId: null,
  replyToId: null,
  data: {},
  createdAt,
  updatedAt,
  ...extra,
});

const task = (
  id: string,
  number: number,
  extra: Partial<BoardTaskView> = {},
): BoardTaskView => ({
  id,
  number,
  title: `Task ${number}`,
  status: "in_progress",
  createdBy: { kind: "agent", agentId: "ada" },
  assigneeAgentId: null,
  conversationId: "group",
  runStatus: "completed",
  comments: 0,
  createdAt: t0,
  updatedAt: t0,
  ...extra,
});

const run = (id: string, extra: Partial<TaskRunView> = {}): TaskRunView => ({
  id,
  agentId: null,
  status: "completed",
  queueReason: null,
  machineId: null,
  sessionId: null,
  continuesRunId: null,
  workspace: null,
  nudged: false,
  error: null,
  createdAt: t0 + minute,
  startedAt: t0 + minute,
  finishedAt: t0 + 3 * minute,
  ...extra,
});

const status = (id: string, to: string, at: number): TaskActivityView => ({
  id,
  kind: "status",
  runId: null,
  actor: { kind: "system", agentId: null },
  body: null,
  data: { from: "in_progress", to },
  createdAt: at,
});

test("a turn is begun when its reply is written, and ended, failed or stopped as the row says", () => {
  const events = groupActivity({
    rows: [
      row("m-done", "done", t0, t0 + 2 * minute),
      row("m-failed", "failed", t0, t0 + minute),
      row("m-stopped", "stopped", t0, t0 + minute),
      row("m-working", "working", t0),
      row("m-waiting", "waiting_for_input", t0),
      row("m-user", "done", t0, t0, { author: "user", agentId: null }),
      row("m-system", "done", t0, t0, { kind: "system", agentId: null }),
      row("m-card", "done", t0, t0, { kind: "task_card" }),
    ],
    tasks: [],
    detail: () => undefined,
  });
  // Newest first; a turn still running, or waiting for the user, has only begun; a user's row,
  // a system row and a card are not turns.
  expect(events.map((event) => event.kind)).toEqual([
    "turnEnded",
    "turnFailed",
    "turnStopped",
    "turnStarted",
    "turnStarted",
    "turnStarted",
    "turnStarted",
    "turnStarted",
  ]);
  const ended = events.find((event) => event.kind === "turnEnded");
  expect(ended && ended.kind === "turnEnded" && ended.duration).toBe(
    2 * minute,
  );
  // Every line is a member's.
  expect(events.every((event) => event.kind.startsWith("turn"))).toBe(true);
  expect(
    events.every((event) => "agentId" in event && event.agentId === "ada"),
  ).toBe(true);
});

test("a task is made by a member or by the user, and its runs and status changes come from its page", () => {
  const events = groupActivity({
    rows: [],
    tasks: [
      task("t12", 12),
      task("t13", 13, { createdBy: { kind: "user", agentId: null } }),
    ],
    detail: (id) =>
      id === "t12"
        ? {
            runs: [
              run("r1"),
              run("r2", { status: "failed", finishedAt: t0 + 5 * minute }),
              run("r3", { status: "interrupted", finishedAt: t0 + 6 * minute }),
              run("r4", {
                status: "queued",
                startedAt: null,
                finishedAt: null,
              }),
            ],
            activity: [
              status("a1", "in_review", t0 + 4 * minute),
              status("a2", "in_progress", t0 + 3 * minute),
              status("a3", "done", t0 + 7 * minute),
              status("a4", "blocked", t0 + 8 * minute),
              status("a5", "cancelled", t0 + 9 * minute),
              { ...status("a6", "todo", t0 + 2 * minute), kind: "comment" },
            ],
          }
        : undefined,
  });
  const said = events.map((event) =>
    [
      event.kind,
      "number" in event ? event.number : "",
      "status" in event ? event.status : "",
      "agentId" in event ? event.agentId : "",
      (event.at - t0) / minute,
    ].join(" "),
  );
  expect(said).toEqual([
    "taskStatus 12 cancelled  9",
    "taskStatus 12 blocked  8",
    "taskStatus 12 done  7",
    "taskRunStopped 12   6",
    "taskRunFailed 12   5",
    "taskStatus 12 in_review  4",
    "taskRunEnded 12   3",
    "taskRunStarted 12   1",
    "taskRunStarted 12   1",
    "taskRunStarted 12   1",
    "taskCreated 12  ada 0",
    // The user's task, its page not at hand: only that it was made, by nobody.
    "taskCreated 13   0",
  ]);
});

test("a task whose page is not at hand still says when its run began, from its row", () => {
  const events = groupActivity({
    rows: [],
    tasks: [task("t12", 12, { runStartedAt: t0 + minute })],
    detail: () => undefined,
  });
  expect(events.map((event) => event.kind)).toEqual([
    "taskRunStarted",
    "taskCreated",
  ]);
});

test("the newest come first, as many as asked for, and nothing without a time", () => {
  const events = groupActivity({
    rows: [
      row("m1", "done", t0, t0 + minute),
      row("m2", "done", t0 + 2 * minute, t0 + 3 * minute),
      row("m3", "done", Number.NaN, Number.NaN),
    ],
    tasks: [],
    detail: () => undefined,
    limit: 3,
  });
  expect(events.map((event) => event.id)).toEqual([
    "turn:m2:ended",
    "turn:m2:started",
    "turn:m1:ended",
  ]);
});

test("how long a turn took is said in units of its own size", () => {
  expect(durationText(0)).toBe("0s");
  expect(durationText(59_000)).toBe("59s");
  expect(durationText(61_000)).toBe("1m 1s");
  expect(durationText(3_600_000)).toBe("1h 0m");
  expect(durationText(86_400_000 + 3_600_000)).toBe("1d 1h");
});

test("names are joined as a sentence joins them", () => {
  expect(joinNames([])).toBe("");
  expect(joinNames(["Lin"])).toBe("Lin");
  expect(joinNames(["Lin", "Ada"])).toBe("Lin and Ada");
  expect(joinNames(["Lin", "Ada", "Grace"])).toBe("Lin, Ada and Grace");
});
