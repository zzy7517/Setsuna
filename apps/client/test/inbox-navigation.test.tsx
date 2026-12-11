import type { App } from "nsh/test";
import { expect, open, test } from "nsh/test";

// A task opened from the inbox goes to the tasks page (#46), from wherever it was opened. What
// follows is checked here on the whole workspace (fixtures/inbox-navigation.tsx): closing the
// last task of the inbox goes back to the inbox where its list is the page's, the way back is
// named for that list, and the palette's task lands on the tasks page too.

const fixture = "./fixtures/inbox-navigation.tsx";
const rowA = "label:#481 Row A";
const rowB = "label:#482 Row B";
/** The inbox page is up: its header says how many rows wait. */
const onInbox = (app: App) =>
  app.texts().some((text) => text.trim() === "waiting for you");
/** The task page of task `number` is drawn (its overview line is the page's own). */
const showing = (app: App, number: number) =>
  app
    .texts()
    .some(
      (text) => text.startsWith(`#${number} `) && text.includes("Created by"),
    );
/** The task page's own inbox bar, on a task opened from the inbox. */
const bar = "label:Accept and archive";
const archive = "label:Archive";
/** The phone's tasks page, the list without a task. */
const taskList = (app: App) => app.shows("text:NEEDS YOU");

async function window(width: number, height: number) {
  const app = await open(fixture, { width, height, locale: "en-US" });
  await app.waitFor("text:Core team");
  return app;
}

test("on a tablet the tasks follow one another, and the last one goes back to the inbox", async () => {
  const app = await window(900, 800);
  await app.press("label:Inbox");
  await app.waitUntil(() => onInbox(app));
  await app.press(rowA);
  await app.waitFor(bar);
  expect(onInbox(app)).toBe(false);
  // The next one still in the inbox takes its place.
  await app.press(archive);
  await app.waitUntil(() => showing(app, 482));
  expect(onInbox(app)).toBe(false);
  // It was the last: closing it is going back to the inbox, whose list is the page's.
  await app.press(archive);
  await app.waitUntil(() => onInbox(app));
  expect(app.shows(bar)).toBe(false);
  expect(app.shows(rowA)).toBe(false);
  expect(app.shows(rowB)).toBe(false);
});

test("on a desktop with the sidebar expanded a sidebar row opens on the tasks page, which stays", async () => {
  const app = await window(1440, 900);
  await app.press(`id:desktop-sidebar >> ${rowA}`);
  await app.waitFor(bar);
  // The page under was the chat: the task is on the tasks page, not docked beside the chat.
  expect(onInbox(app)).toBe(false);
  expect(app.shows(bar)).toBe(true);
  await app.press(archive);
  await app.waitUntil(() => showing(app, 482));
  await app.press(archive);
  await app.waitUntil(() => !app.shows(bar));
  // Both rows have left the sidebar, and the tasks page stays: its rows are in view there.
  expect(onInbox(app)).toBe(false);
  expect(app.shows(`id:desktop-sidebar >> ${rowA}`)).toBe(false);
  expect(app.shows(`id:desktop-sidebar >> ${rowB}`)).toBe(false);
});

test("on a desktop with the sidebar collapsed the inbox's list is on its page, and closing goes back to it", async () => {
  const app = await window(1440, 900);
  await app.press("label:Collapse sidebar");
  await app.press("label:Inbox");
  await app.waitUntil(() => onInbox(app));
  await app.press(rowA);
  await app.waitFor(bar);
  await app.press(archive);
  await app.waitUntil(() => showing(app, 482));
  await app.press(archive);
  await app.waitUntil(() => onInbox(app));
  expect(app.shows(bar)).toBe(false);
});

test("on a phone the task's own back returns to the inbox and says so", async () => {
  const app = await window(390, 844);
  await app.press("label:Inbox");
  await app.waitUntil(() => onInbox(app));
  await app.press(rowA);
  await app.waitFor(bar);
  // The way back is named for the list it returns to.
  expect(app.shows("label:Back to inbox")).toBe(true);
  expect(app.shows("label:Back to tasks")).toBe(false);
  await app.press("label:Back to inbox");
  await app.waitUntil(() => onInbox(app));
  // A task opened from the Tasks tab goes back to that list, as before.
  await app.press("label:Tasks");
  await app.press("text:Row B");
  await app.waitFor("label:Back to tasks");
  expect(app.shows(bar)).toBe(false);
  await app.press("label:Back to tasks");
  await app.waitUntil(() => taskList(app));
  expect(app.shows("label:Back to tasks")).toBe(false);
});

test("a task the palette opens from the inbox page lands on the tasks page, not over the inbox", async () => {
  const app = await window(1440, 900);
  await app.press("label:Inbox");
  await app.waitUntil(() => onInbox(app));
  await app.keyboard.press("mod+k");
  await app.waitFor("id:command-palette");
  const search = "label:Search or run a command";
  await app.type(search, "Row B");
  await app.submit(search);
  await app.waitUntil(() => showing(app, 482));
  await app.waitUntil(() => !app.shows("id:command-palette"));
  expect(onInbox(app)).toBe(false);
  // Not opened from one of its rows: there is no inbox bar on it.
  expect(app.shows(bar)).toBe(false);
});
