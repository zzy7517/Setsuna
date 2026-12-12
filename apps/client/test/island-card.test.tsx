import { expect, open, test } from "nsh/test";

// The line at the top of the window (docs/DESIGN.md §17): what waits on the person and what is
// running, in one press counting them, and the few newest of them one press further away.

const fixture = "./fixtures/island.tsx";

async function island(shape: "busy" | "quiet" = "busy") {
  const app = await open(fixture, {
    width: 1024,
    height: 700,
    locale: "en-US",
    urlScheme: `eta://fixture/${shape}`,
  });
  return app;
}

test("the line counts what waits on the person first, and what runs after it", async () => {
  const app = await island();
  await app.waitFor("id:island-capsule");
  // One question waits, one row is for the person to review, one task is running.
  expect(app.texts()).toContain("1 waiting on you");
  expect(app.texts()).toContain("1 to review · 1 running");
});

test("nothing waits and nothing runs: there is no line", async () => {
  const app = await island("quiet");
  expect(app.shows("id:island-capsule")).toBe(false);
});

test("a press lists what it counts, a row at a time, in each state's own words", async () => {
  const app = await island();
  await app.press("id:island-capsule");
  await app.waitFor("id:island-card");
  // The groups' headings are the design's small uppercase captions (DESIGN §5).
  expect(app.texts()).toContain("WAITING ON YOU");
  expect(app.texts()).toContain("FOR YOU TO REVIEW");
  expect(app.texts()).toContain("RUNNING NOW");
  expect(app.texts()).toContain("Which changelog?");
  expect(app.texts()).toContain("Row r1");
  expect(app.texts()).toContain("Write the island");
  // A task's row says its number; a question's does not.
  expect(app.texts()).toContain("#11");
});

test("a row opens where the thing lives, and the card closes behind it", async () => {
  const app = await island();
  await app.press("id:island-capsule");
  await app.waitFor("id:island-card");
  await app.press("id:island-card >> label:Write the island");
  await app.waitUntil(() => app.texts().includes("task task-11"));
  // It leaves over the popup's own exit (`ui/popover.tsx`), so it is gone a moment later.
  await app.waitUntil(() => !app.shows("id:island-card"));
});

test("the card's own way out goes to the page that holds the other rows", async () => {
  const app = await island();
  await app.press("id:island-capsule");
  await app.waitFor("id:island-card");
  await app.press("id:island-card >> label:Inbox");
  await app.waitUntil(() => app.texts().includes("inbox"));
  // Gone with the press, as a row's is: the page it opened is the thing to look at.
  await app.waitUntil(() => !app.shows("id:island-card"));
});

test("the device's switch keeps the line away, and says so before it is drawn", async () => {
  const app = await open(fixture, {
    width: 1024,
    height: 700,
    locale: "en-US",
    urlScheme: "eta://fixture/busy",
    storage: { "yuki.notifications.v1": JSON.stringify({ island: false }) },
  });
  // The switch is read from storage a moment after the app opens.
  await app.waitFor("text:island off");
  expect(app.shows("id:island-capsule")).toBe(false);
});
