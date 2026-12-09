import type { App } from "nsh/test";
import { expect, open, test } from "nsh/test";

// The sidebar's groups under their sections on a host that says something of each: the headings
// with their counts, what a folded section keeps, the archived at the foot, and archiving from
// the menu (at once with a toast to take it back, or asked about first while a reply runs).

const fixture = "./fixtures/group-sections-list.tsx";
/** How the device keeps which sections are folded. */
const foldKey = "eta.groups-folded.v1";

async function sidebar(
  storage: Record<string, string> = {},
  options: { locale?: "en-US" | "zh-CN" } = {},
) {
  const phone = storage.layout === "phone";
  const app = await open(fixture, {
    platform: "linux",
    width: phone ? 390 : 1024,
    height: 700,
    locale: options.locale ?? "en-US",
    clock: {},
    storage,
  });
  await app.waitFor("label:Asking");
  return app;
}

/** Whether the list reads down the screen in this order. */
function reads(app: App, names: string[]): boolean {
  const at = names.map((name) => app.texts().indexOf(name));
  if (at.some((place) => place < 0)) return false;
  return at.every((place, index) => index === 0 || place > at[index - 1]!);
}

/** Where a text stands down the screen, -1 when it is not there. A caption is drawn in caps. */
const top = (app: App, text: string) => {
  const box = app.layout(`text:${text}`);
  return box ? box.y : -1;
};

test("groups read under waiting, working and other, each heading with its count", async () => {
  const app = await sidebar();
  expect(app.shows("label:Waiting for you 2")).toBe(true);
  expect(app.shows("label:Working 1")).toBe(true);
  expect(app.shows("label:Other 3")).toBe(true);
  expect(
    reads(app, [
      "Asking",
      "Checking",
      "Busy",
      "Launch",
      "Pricing page",
      "Docs",
    ]),
  ).toBe(true);
  // A question comes before a task to check; the headings stand over their own rows.
  expect(top(app, "WAITING FOR YOU")).toBeLessThan(top(app, "Asking"));
  expect(top(app, "WORKING")).toBeLessThan(top(app, "Busy"));
  expect(top(app, "Busy")).toBeLessThan(top(app, "OTHER"));
  expect(top(app, "OTHER")).toBeLessThan(top(app, "Launch"));
});

test("the archived fold at the foot, and open by their heading", async () => {
  const app = await sidebar();
  expect(app.shows("label:Archived 1")).toBe(true);
  // Folded to start with: the heading is there, its row is not.
  expect(app.shows("text:Gone")).toBe(false);
  expect(top(app, "ARCHIVED")).toBeGreaterThan(top(app, "Docs"));
  await app.press("label:Archived 1");
  expect(app.shows("text:Gone")).toBe(true);
  expect(app.shows("label:Restore chat")).toBe(true);
  expect(top(app, "ARCHIVED")).toBeLessThan(top(app, "Gone"));
  // The choice is kept on the device, and comes back.
  expect(JSON.parse(app.storage()[foldKey]!)).toEqual({ archived: false });
  const again = await sidebar({
    [foldKey]: JSON.stringify({ archived: false }),
  });
  await again.waitFor("text:Gone");
  expect(again.shows("label:Restore chat")).toBe(true);
});

test("a folded section keeps what is unread and the group that is open, and nothing else", async () => {
  const app = await sidebar({ selected: "launch", unread: "docs" });
  await app.waitFor("label:Pricing page");
  await app.press("label:Other 3");
  expect(app.shows("label:Pricing page")).toBe(false);
  expect(app.shows("label:Launch")).toBe(true);
  expect(app.shows("label:Docs")).toBe(true);
  // The count says what the section holds, folded or not, and the other sections stay.
  expect(app.shows("label:Other 3")).toBe(true);
  expect(app.shows("label:Asking")).toBe(true);
  expect(JSON.parse(app.storage()[foldKey]!)).toEqual({ other: true });
  await app.press("label:Other 3");
  expect(app.shows("label:Pricing page")).toBe(true);
  expect(JSON.parse(app.storage()[foldKey]!)).toEqual({ other: false });
});

test("a group is restored from the archived section and goes back among the others", async () => {
  const app = await sidebar();
  await app.press("label:Archived 1");
  await app.press("label:Restore chat");
  // Gone said its last word before the others, so it reads last of them.
  await app.waitUntil(() =>
    reads(app, ["Launch", "Pricing page", "Docs", "Gone"]),
  );
  expect(app.shows("label:Restore chat")).toBe(false);
  expect(app.shows("label:Archived 1")).toBe(false);
  await app.waitFor("text:Restored “Gone”");
});

test("a group with no reply running is archived at once, with five seconds to take it back", async () => {
  const app = await sidebar();
  await app.rightClick("label:Docs");
  // No dialog follows: the menu says so by its plain "Archive".
  expect(app.shows("label:Archive…")).toBe(false);
  await app.press("label:Archive");
  expect(app.shows("text:Archive “Docs”?")).toBe(false);
  await app.waitUntil(() => !app.shows("label:Docs"));
  await app.waitFor("text:Archived “Docs”");
  expect(app.shows("label:Other 2")).toBe(true);
  expect(app.shows("label:Archived 2")).toBe(true);
  // A moment before the five seconds, it can still be taken back, to where it stood.
  await app.clock!.runFor(4900);
  await app.press("id:toast >> label:Undo");
  expect(app.shows("id:toast")).toBe(false);
  await app.waitUntil(() => reads(app, ["Launch", "Pricing page", "Docs"]));
  expect(app.shows("label:Other 3")).toBe(true);
  expect(app.shows("label:Archived 1")).toBe(true);
  // After the five seconds the toast is gone, and the group stays archived.
  await app.rightClick("label:Docs");
  await app.press("label:Archive");
  await app.waitUntil(() => !app.shows("label:Docs"));
  await app.clock!.runFor(5100);
  expect(app.shows("id:toast")).toBe(false);
  expect(app.shows("label:Docs")).toBe(false);
  expect(app.shows("label:Archived 2")).toBe(true);
});

test("a group with a reply running is asked about first, and nothing changes when it is not confirmed", async () => {
  const app = await sidebar();
  await app.rightClick("label:Busy");
  await app.press("label:Archive…");
  expect(app.shows("text:Archive “Busy”?")).toBe(true);
  expect(app.texts()).toContain(
    "1 reply is still running. Archiving does not stop it.",
  );
  await app.press("label:Cancel");
  expect(app.shows("text:Archive “Busy”?")).toBe(false);
  expect(app.shows("label:Busy")).toBe(true);
  expect(app.shows("id:toast")).toBe(false);
});

test("a search reads the matching rows flat, under no heading", async () => {
  const phone = await sidebar({ layout: "phone" });
  expect(phone.shows("label:Waiting for you 2")).toBe(true);
  await phone.press("label:Search conversations");
  await phone.type("label:Search conversations", "do");
  expect(phone.shows("label:Docs")).toBe(true);
  expect(phone.shows("label:Asking")).toBe(false);
  expect(phone.shows("label:Other 1")).toBe(false);
  expect(phone.shows("label:Waiting for you 2")).toBe(false);
});

test("on a phone the sections read the same, under the list's own heading", async () => {
  const app = await sidebar({ layout: "phone" });
  expect(app.shows("label:Waiting for you 2")).toBe(true);
  expect(app.shows("label:Working 1")).toBe(true);
  expect(app.shows("label:Other 3")).toBe(true);
  expect(
    reads(app, [
      "Asking",
      "Checking",
      "Busy",
      "Launch",
      "Pricing page",
      "Docs",
    ]),
  ).toBe(true);
  expect(top(app, "CHATS")).toBeGreaterThanOrEqual(0);
  expect(top(app, "CHATS")).toBeLessThan(top(app, "WAITING FOR YOU"));
  expect(app.shows("label:Archived 1")).toBe(true);
});

test("the headings say the same in Chinese", async () => {
  const app = await sidebar({}, { locale: "zh-CN" });
  expect(app.shows("label:等你回答 2")).toBe(true);
  expect(app.shows("label:工作中 1")).toBe(true);
  expect(app.shows("label:其他 3")).toBe(true);
  expect(app.shows("label:已归档 1")).toBe(true);
  await app.press("label:已归档 1");
  expect(app.shows("label:恢复聊天")).toBe(true);
  await app.press("label:恢复聊天");
  await app.waitFor("text:已恢复「Gone」");
  await app.waitUntil(() => reads(app, ["Docs", "Gone"]));
});
