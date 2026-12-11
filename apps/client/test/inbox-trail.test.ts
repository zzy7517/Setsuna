import type { InboxItemView } from "@eta/client-contracts";
import { expect, test } from "nsh/test";
import {
  inboxOpenUnread,
  nextInboxTask,
  snoozeUntil,
} from "../src/services/inbox-trail";

const night = new Date(2026, 11, 9, 23, 0, 0, 0).getTime();

test("a day-long snooze that lands overnight comes back at 09:00", () => {
  const landed = new Date(snoozeUntil("1d", night));
  expect(landed.getHours()).toBe(9);
  expect(landed.getMinutes()).toBe(0);
  expect(landed.getDate()).toBe(11);
  expect(snoozeUntil("1h", night) - night).toBe(60 * 60 * 1000);
});

function row(extra: Partial<InboxItemView>): InboxItemView {
  return {
    id: "t",
    taskId: "t",
    kind: "comment",
    unread: true,
    archived: false,
    snoozeUntil: null,
    held: 0,
    woke: null,
    title: "Ship",
    number: 1,
    detail: "",
    status: "in_progress",
    actorAgentId: null,
    conversationId: null,
    messageId: null,
    at: 1,
    ...extra,
  };
}

test("the inbox count skips archived rows and rows still snoozed", () => {
  const now = 1_000;
  expect(
    inboxOpenUnread(
      [
        row({ id: "open" }),
        row({ id: "read", unread: false }),
        row({ id: "filed", archived: true }),
        row({ id: "later", snoozeUntil: now + 1 }),
        row({ id: "due", snoozeUntil: now }),
      ],
      now,
    ),
  ).toBe(2);
});

/** A task's row still in the inbox, and one that has left it. */
const inRow = (taskId: string) => row({ id: taskId, taskId });
const gone = (taskId: string) => row({ id: taskId, taskId, archived: true });

test("after a row leaves, the next one still in the inbox follows, never one handled before", () => {
  const now = 1_000;
  // Worked from the top: a and b are handled, c is the last one to leave. Nothing is left.
  expect(
    nextInboxTask(["a", "b", "c"], [gone("a"), gone("b"), gone("c")], "c", now),
  ).toEqual({ type: "last" });
  // a handled, c leaves: b above it is still in the inbox.
  expect(
    nextInboxTask(
      ["a", "b", "c"],
      [gone("a"), inRow("b"), gone("c")],
      "c",
      now,
    ),
  ).toEqual({ type: "next", taskId: "b" });
  // The one below when it is there; a row that left in between is stepped over.
  expect(
    nextInboxTask(
      ["a", "b", "c", "d"],
      [inRow("a"), inRow("b"), gone("c"), inRow("d")],
      "b",
      now,
    ),
  ).toEqual({ type: "next", taskId: "d" });
  // Snoozed is gone too, as far as the inbox is showing.
  expect(
    nextInboxTask(
      ["b", "c"],
      [inRow("b"), row({ id: "c", taskId: "c", snoozeUntil: now + 1 })],
      "b",
      now,
    ),
  ).toEqual({ type: "last" });
  // A row that came after the list was remembered is not on the trail.
  expect(
    nextInboxTask(["a", "b"], [inRow("a"), inRow("b"), inRow("new")], "b", now),
  ).toEqual({ type: "next", taskId: "a" });
});

test("a task that was not opened from the inbox has nothing to go on to", () => {
  expect(nextInboxTask([], [inRow("a")], "a", 1_000)).toEqual({ type: "none" });
  expect(nextInboxTask(["a"], [inRow("a")], "elsewhere", 1_000)).toEqual({
    type: "none",
  });
});
