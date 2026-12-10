import type { InboxItemView } from "@eta/client-contracts";
import { expect, test } from "nsh/test";
import {
  activeConditionCount,
  compareInboxRows,
  emptyInboxQuery,
  facetCount,
  leaveReason,
  nextInboxId,
  rowTime,
  selectRows,
  type InboxFacts,
  type InboxQuery,
} from "../src/services/inbox/order";

function row(
  extra: Partial<InboxItemView> & Pick<InboxItemView, "id">,
): InboxItemView {
  return {
    taskId: extra.id,
    kind: "comment",
    unread: true,
    archived: false,
    snoozeUntil: null,
    held: 0,
    woke: null,
    title: extra.id,
    number: 1,
    detail: "",
    status: "in_progress",
    actorAgentId: "ada",
    conversationId: null,
    messageId: null,
    at: 1,
    ...extra,
  };
}

const now = 1_700_000_000_000;

test("a row sorts by surfacedAt, and an old host falls back to at", () => {
  const woken = row({ id: "woken", at: 10, surfacedAt: 50 });
  const fresh = row({ id: "fresh", at: 40, surfacedAt: 40 });
  const legacy = row({ id: "legacy", at: 30 });
  expect(rowTime(legacy)).toBe(30);
  expect(
    [fresh, woken, legacy].sort(compareInboxRows).map((item) => item.id),
  ).toEqual(["woken", "fresh", "legacy"]);
});

test("the three views keep archived and still-snoozed rows apart", () => {
  const items = [
    row({ id: "open", at: 3 }),
    row({ id: "filed", at: 2, archived: true }),
    row({ id: "later", at: 1, snoozeUntil: now + 1 }),
    row({ id: "due", at: 4, snoozeUntil: now, woke: "due" }),
  ];
  const ids = (view: "open" | "archived" | "snoozed") =>
    selectRows({ items, view, now }).map((item) => item.id);
  expect(ids("open")).toEqual(["due", "open"]);
  expect(ids("archived")).toEqual(["filed"]);
  expect(ids("snoozed")).toEqual(["later"]);
});

test("the next row is the one below, or the one above when it was last", () => {
  expect(nextInboxId(["a", "b", "c"], "b")).toBe("c");
  expect(nextInboxId(["a", "b", "c"], "c")).toBe("b");
  expect(nextInboxId(["a"], "a")).toBeUndefined();
  expect(nextInboxId(["a", "b"], "missing")).toBeUndefined();
});

test("unread and idle pin the open row, and a row that left says why", () => {
  const items = [
    row({ id: "read", unread: false, at: 2 }),
    row({ id: "busy", at: 1 }),
  ];
  const facts = new Map<string, InboxFacts>([
    ["read", { projectId: "p", agentBusy: false }],
    ["busy", { projectId: "p", agentBusy: true }],
  ]);
  const unread: InboxQuery = { ...emptyInboxQuery(), unread: true };
  expect(
    selectRows({ items, facts, view: "open", query: unread, now }).map(
      (item) => item.id,
    ),
  ).toEqual(["busy"]);
  expect(
    selectRows({
      items,
      facts,
      view: "open",
      query: unread,
      now,
      pinned: ["read"],
    }).map((item) => item.id),
  ).toEqual(["read", "busy"]);
  const idle: InboxQuery = { ...emptyInboxQuery(), agent: "idle" };
  expect(
    selectRows({ items, facts, view: "open", query: idle, now }).map(
      (item) => item.id,
    ),
  ).toEqual(["read"]);
  expect(
    selectRows({
      items,
      facts,
      view: "open",
      query: idle,
      now,
      pinned: ["busy"],
    }).map((item) => item.id),
  ).toEqual(["read", "busy"]);
  const filed = row({ id: "filed", archived: true });
  expect(leaveReason(filed, undefined, "open", emptyInboxQuery(), now)).toBe(
    "archived",
  );
  const later = row({ id: "later", snoozeUntil: now + 5 });
  expect(leaveReason(later, undefined, "open", emptyInboxQuery(), now)).toBe(
    "snoozed",
  );
  expect(
    leaveReason(
      row({ id: "read", unread: false }),
      undefined,
      "open",
      unread,
      now,
    ),
  ).toBe("filter");
});

test("a facet count ignores its own field and the archived view ignores the agent filter", () => {
  const items = [
    row({ id: "q", kind: "question", at: 3, actorAgentId: "ada" }),
    row({ id: "c", kind: "comment", at: 2, actorAgentId: null }),
    row({
      id: "f",
      kind: "failed",
      at: 1,
      actorAgentId: "ada",
      archived: true,
    }),
  ];
  const query: InboxQuery = {
    ...emptyInboxQuery(),
    kinds: { values: ["question"], negate: false },
  };
  expect(
    facetCount(
      items,
      undefined,
      "open",
      query,
      "kinds",
      now,
      (item) => item.kind === "comment",
    ),
  ).toBe(1);
  expect(
    facetCount(
      items,
      undefined,
      "open",
      query,
      "kinds",
      now,
      (item) => item.kind === "question",
    ),
  ).toBe(1);
  const facts = new Map<string, InboxFacts>([
    ["q", { projectId: null, agentBusy: true }],
    ["c", { projectId: null, agentBusy: false }],
  ]);
  const busy: InboxQuery = { ...emptyInboxQuery(), agent: "running" };
  expect(
    selectRows({ items, facts, view: "open", query: busy, now }).map(
      (item) => item.id,
    ),
  ).toEqual(["q"]);
  expect(
    selectRows({ items, facts, view: "archived", query: busy, now }).map(
      (item) => item.id,
    ),
  ).toEqual(["f"]);
  expect(activeConditionCount(busy, "open")).toBe(1);
  expect(activeConditionCount(busy, "archived")).toBe(0);
});

test("is and is-not, and who a row is from", () => {
  const items = [
    row({ id: "ada", actorAgentId: "ada", status: "in_review" }),
    row({ id: "sys", actorAgentId: null, status: "in_progress", at: 2 }),
  ];
  const notAda: InboxQuery = {
    ...emptyInboxQuery(),
    from: { values: ["ada"], negate: true },
  };
  expect(
    selectRows({ items, view: "open", query: notAda, now: 10 }).map(
      (item) => item.id,
    ),
  ).toEqual(["sys"]);
  const review: InboxQuery = {
    ...emptyInboxQuery(),
    status: { values: ["in_review"], negate: false },
  };
  expect(
    selectRows({ items, view: "open", query: review, now: 10 }).map(
      (item) => item.id,
    ),
  ).toEqual(["ada"]);
});
