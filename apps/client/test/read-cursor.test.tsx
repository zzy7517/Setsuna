import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/read-cursor.tsx";

test("a reply that arrives in the background stays unread until the app is in front", async () => {
  const app = await open(fixture, {
    platform: "linux",
    width: 1100,
    height: 700,
  });
  await app.waitFor("text:Hello from Ada");
  // The chat is open, focused, and at the end: the reply already there is read.
  await app.waitFor("id:marked >> text:2");
  await app.setLifecycle("background");
  await app.press("label:Arrive");
  await app.waitFor("text:Reply 3");
  expect(app.texts()).toContain("2");
  expect(app.texts()).not.toContain("3");
  // The marked label is still 2. Coming back to the end, in front, reads the new reply.
  await app.setLifecycle("active");
  await app.waitFor("id:marked >> text:3");
});

test("a reply that arrives while reading older messages stays unread until the end", async () => {
  const app = await open(fixture, {
    platform: "linux",
    width: 1100,
    height: 420,
    storage: { tall: "1" },
  });
  await app.waitFor("id:marked >> text:28");
  await app.scroll("id:conversation-messages", -2500);
  await app.waitFor("label:Back to the latest");
  await app.press("label:Arrive");
  await app.wait(100);
  // The new reply is below the screen, so the chat stays unread.
  expect(app.shows("id:marked >> text:28")).toBe(true);
  expect(app.shows("id:marked >> text:29")).toBe(false);
  await app.press("label:Back to the latest");
  await app.waitFor("id:marked >> text:29");
  await app.waitFor("text:Reply 29");
});
