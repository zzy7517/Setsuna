import type { App } from "nsh/test";
import { expect, open, test } from "nsh/test";
import { faceColor } from "../src/components/face-color";
import { palette } from "../src/components/theme";

// A conversation's panel (docs/DESIGN.md §2, the conversation page): the group's state on top,
// the Activity tab in the middle, a waiting question answered at the bottom; and the window's keys
// of a card that stands in for the composer (§12). How the panel looks is in the screenshots the
// progress file names, taken in a real browser.

const fixture = "./fixtures/panel-activity.tsx";
const question = "id:question-q1";

const openAt = (scenario: string, width = 1440, locale = "en-US") =>
  open(fixture, {
    width,
    height: 1000,
    locale,
    platform: "web",
    urlScheme: `eta://fixture/${scenario}`,
  });

/** What happened in the group, newest first, as its lines read. */
const lines = [
  "Ada started a turn",
  "Grace failed",
  "Grace started a turn",
  "You created task #13 Write the docs",
  "#12 Implement the login API In review",
  // Lin's turn began at 2m and took 2m 3s: it ended just after the task's run did.
  "Lin finished a turn · took 2m 3s",
  "#12 Implement the login API finished its run",
  "Lin started a turn",
  "Lin created task #12 Implement the login API",
  "#12 Implement the login API started running",
];

test("the panel opens on Activity: the group's state on top, no Pending tab, what waits at the bottom", async () => {
  const app = await openAt("single");
  await app.waitFor("label:Activity");
  expect(app.shows("label:Context")).toBe(true);
  expect(app.shows("label:Tasks")).toBe(true);
  expect(app.count("label:Pending")).toBe(0);
  const status = app.layout("id:group-status")!;
  const tabs = app.layout("label:Activity")!;
  const activity = app.layout("id:panel-activity")!;
  const waiting = app.layout("id:panel-waiting")!;
  expect(status.y).toBeLessThan(tabs.y);
  expect(tabs.y).toBeLessThan(activity.y);
  // The activity scrolls in the middle; what waits holds the panel's bottom, whole on screen.
  expect(activity.y).toBeLessThan(waiting.y);
  expect(waiting.y + waiting.height).toBeLessThanOrEqual(1000);
  // A question and a task to check.
  expect(app.texts()).toContain("2 waiting for you");
  expect(app.accessibility("id:group-status")?.name).toBe("2 waiting for you");
  // The panel lists what waits: the strip above the transcript does not point at it again.
  expect(app.count("label:Jump to question")).toBe(0);
});

test("the Activity tab says what happened, newest first, a member's name in the colour of its face", async () => {
  const app = await openAt("single");
  await app.waitFor("label:Activity");
  // The newest line is the first of Ada's many; the others are the group's own, each once.
  const y = (line: string, nth = 0) =>
    app.layout(`id:panel-activity >> label:${line} >> nth=${nth}`)!.y;
  const rows = lines.map((line) => y(line));
  for (let i = 1; i < rows.length; i++)
    expect(rows[i - 1]).toBeLessThan(rows[i]);
  // The time each line happened is said at its right end.
  expect(app.texts()).toContain("18m");
  const name = app.spanStyle("id:panel-activity >> text:Lin >> nth=0");
  expect(name.color).toBe(`${faceColor("lin", palette("light").canvas)}ff`);
});

test("in Chinese the lines read in Chinese", async () => {
  const app = await openAt("quiet", 1440, "zh-CN");
  await app.waitFor("label:动态");
  const texts = app.texts();
  // Nothing waits: who is working. Ada is; Grace waits for input, which is still a turn.
  expect(texts).toContain("Ada 和 Grace 在跑");
  for (const line of [
    "Ada 开始了一轮",
    "Grace 这一轮失败了",
    "你建了任务 #13 Write the docs",
    "Lin 做完了一轮 · 用时 2 分 3 秒",
    "Lin 开始了一轮",
    "#12 Implement the login API 开始运行",
    "Lin 建了任务 #12 Implement the login API",
  ])
    expect(texts).toContain(line);
  expect(app.shows("id:panel-waiting")).toBe(false);
});

test("a line takes the reader to where it happened: a task to its page, a turn to its reply", async () => {
  const app = await openAt("single");
  await app.waitFor("label:Activity");
  await app.press("label:Lin created task #12 Implement the login API");
  await app.waitFor("text:Opened task t12");
  // The task takes the panel's place; what waits is not drawn beside its own card.
  expect(app.shows("id:panel-waiting")).toBe(false);

  const other = await openAt("single");
  await other.waitFor("label:Activity");
  expect(other.shows("text:Login API done, see auth.md.")).toBe(false);
  await other.press("label:Lin finished a turn · took 2m 3s");
  await other.waitFor("text:Login API done, see auth.md.");
});

test("the tablet's drawer shows the same panel, and a turn's line closes it on the way to the reply", async () => {
  const app = await openAt("single", 834);
  await app.press("label:Panel");
  await app.waitFor("label:Activity");
  expect(app.shows("id:group-status")).toBe(true);
  expect(app.shows(question)).toBe(true);
  await app.press("label:Lin finished a turn · took 2m 3s");
  await app.waitFor("text:Login API done, see auth.md.");
  expect(app.shows("label:Activity")).toBe(false);
});

test("a waiting question is answered in the panel, from its options, and goes", async () => {
  const app = await openAt("single");
  await app.waitFor(question);
  expect(app.shows("id:panel-waiting >> text:Waiting for you 2")).toBe(true);
  // One card of the question, in the panel: the transcript has none, its reply not being in it.
  expect(app.count(question)).toBe(1);
  await app.press("id:panel-waiting >> label:Postgres");
  await app.waitFor(
    'text:Answered q1 {"kind":"selection","selections":["Postgres"]}',
  );
  expect(app.shows(question)).toBe(false);
  // The task to check still waits.
  expect(app.shows("text:Tasks to check 1")).toBe(true);
  await app.press("id:panel-waiting >> label:#12 Implement the login API");
  await app.waitFor("text:Opened task t12");
});

test("with the panel closed the transcript's card takes the keys; open, the panel's card does and no strip points at it", async () => {
  const options = {
    width: 1440,
    height: 1000,
    locale: "en-US",
    platform: "web",
    urlScheme: "eta://fixture/onreply",
  } as const;
  const closed = await open(fixture, {
    ...options,
    storage: { "eta.panel.open": "false" },
  });
  await closed.waitFor(question);
  expect(closed.shows("id:panel-waiting")).toBe(false);
  await closed.keyboard.press("2");
  await closed.waitFor(
    'text:Answered q1 {"kind":"selection","selections":["SQLite"]}',
  );

  const opened = await open(fixture, options);
  await opened.waitFor("id:panel-waiting >> id:question-q1");
  // Asked in a reply on screen, the transcript keeps its card; the panel lists it too.
  expect(opened.count(question)).toBe(2);
  expect(opened.count("label:Jump to question")).toBe(0);
  await opened.keyboard.press("1");
  await opened.waitFor(
    'text:Answered q1 {"kind":"selection","selections":["Postgres"]}',
  );
});

test("a question with no reply in the transcript is pointed at by the strip only while the panel is closed", async () => {
  const closed = await open(fixture, {
    width: 1440,
    height: 1000,
    locale: "en-US",
    platform: "web",
    storage: { "eta.panel.open": "false" },
    urlScheme: "eta://fixture/single",
  });
  await closed.waitFor("label:Jump to question");
  await closed.press("label:Jump to question");
  // Nowhere in the transcript to take the reader: the dialog answers it.
  await closed.waitFor("text:Send answer");
});

test("a digit picks that option, and Enter picks nothing when one answer is awaited", async () => {
  const app = await openAt("single");
  await app.waitFor(question);
  await app.keyboard.press("enter");
  expect(app.shows("text:Nothing answered")).toBe(true);
  await app.keyboard.press("2");
  await app.waitFor(
    'text:Answered q1 {"kind":"selection","selections":["SQLite"]}',
  );
});

test("Esc answers No answer", async () => {
  const app = await openAt("single");
  await app.waitFor(question);
  await app.keyboard.press("escape");
  await app.waitFor('text:Answered q1 {"kind":"none"}');
});

test("Esc goes to an open dialog first, and the question keeps waiting", async () => {
  const app = await openAt("single");
  await app.waitFor(question);
  await app.press("label:Open dialog");
  await app.waitFor("text:A dialog is open");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("text:A dialog is open"));
  expect(app.shows("text:Nothing answered")).toBe(true);
  expect(app.shows(question)).toBe(true);
  // With the dialog gone, Esc is the card's.
  await app.keyboard.press("escape");
  await app.waitFor('text:Answered q1 {"kind":"none"}');
});

test("the keys wait while the composer has the focus", async () => {
  const app = await openAt("single");
  await app.waitFor(question);
  await app.type("id:eta-editor", "1");
  await app.wait(100);
  expect(app.shows("text:Nothing answered")).toBe(true);
  await app.keyboard.press("enter");
  // The composer's Enter sent the message; the card is untouched.
  expect(app.shows("text:Nothing answered")).toBe(true);
});

test("several options are picked with digits and sent together with Enter", async () => {
  const app = await openAt("multi");
  await app.waitFor(question);
  await app.keyboard.press("1");
  await app.keyboard.press("2");
  expect(app.shows("text:Nothing answered")).toBe(true);
  await app.keyboard.press("enter");
  await app.waitFor(
    'text:Answered q1 {"kind":"selection","selections":["Postgres","SQLite"]}',
  );
});

test("a focused control's own Enter comes before the card's", async () => {
  const app = await openAt("multi");
  await app.waitFor(question);
  await app.keyboard.press("1");
  await app.keyboard.press("tab");
  await app.keyboard.press("enter");
  // The first control of the page took the Enter; the selection was not sent.
  await app.waitFor("text:First pressed");
  expect(app.shows("text:Nothing answered")).toBe(true);
  expect(app.accessibility("label:Postgres")?.selected).toBe(true);
});

test("a proposal waiting takes the keys once no question does: Enter approves it, Esc declines", async () => {
  const app = await openAt("proposal");
  await app.waitFor(question);
  await app.keyboard.press("enter");
  // A question waits first: its Enter sends nothing unpicked, and the proposal is left alone.
  expect(app.shows("text:Nothing decided")).toBe(true);
  await app.keyboard.press("escape");
  await app.waitFor('text:Answered q1 {"kind":"none"}');
  await app.keyboard.press("enter");
  await app.waitFor("text:Decided op-pending approve");

  const other = await openAt("proposalonly");
  await other.waitFor("id:panel-waiting");
  await other.keyboard.press("escape");
  await other.waitFor("text:Decided op-pending reject");
});

test("with the panel closed the transcript's proposal card takes the keys", async () => {
  const app = await open(fixture, {
    width: 1440,
    height: 1000,
    locale: "en-US",
    platform: "web",
    storage: { "eta.panel.open": "false" },
    urlScheme: "eta://fixture/proposalonly",
  });
  await app.waitFor("id:proposal-status:op-pending");
  expect(app.count("id:proposal-status:op-pending")).toBe(1);
  await app.keyboard.press("enter");
  await app.waitFor("text:Decided op-pending approve");
});

test("however much waits, the bottom of the panel takes no more than half of it", async () => {
  const app = await openAt("crowded");
  await app.waitFor("id:panel-waiting");
  expect(app.texts()).toContain("Waiting for you 11");
  expect(app.count("id:panel-waiting >> id:question-q1")).toBe(1);
  expect(app.texts()).toContain("Tasks to check 6");
  const waiting = app.layout("id:panel-waiting")!;
  const status = app.layout("id:group-status")!;
  const activity = app.layout("id:panel-activity")!;
  // The panel runs from its status line to the bottom of the window.
  expect(waiting.height).toBeLessThanOrEqual((1000 - status.y) / 2 + 1);
  expect(waiting.y + waiting.height).toBeLessThanOrEqual(1000);
  // The middle keeps the rest, and the first question is whole inside the bottom.
  expect(activity.y).toBeLessThan(waiting.y);
  const first = app.layout("id:panel-waiting >> id:question-q1")!;
  expect(first.y).toBeGreaterThanOrEqual(waiting.y);
  expect(first.y + first.height).toBeLessThanOrEqual(
    waiting.y + waiting.height,
  );
});
