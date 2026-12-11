import { expect, open, test } from "nsh/test";

// The inbox bar on a task opened from the inbox: once the task's row has left, it opens the next
// one still in the inbox, and when that was the last it closes the task (see
// fixtures/inbox-task-bar.tsx, which writes what it went on to on screen).

const fixture = "./fixtures/inbox-task-bar.tsx";
const said = (app: Awaited<ReturnType<typeof open>>) => app.texts();

test("archiving a row opens the next one still in the inbox, the one above when it was last", async () => {
  const app = await open(fixture, { locale: "en-US" });
  await app.press("label:Archive");
  await app.waitUntil(() => said(app).includes("task:a"));
});

test("worked from the top, the last row closes the task instead of going back to one handled before", async () => {
  const app = await open(fixture, { locale: "en-US" });
  // `a` was handled first, then `b` was opened from the inbox: nothing is left after it.
  await app.press("label:Handle a");
  await app.press("label:Archive");
  await app.waitUntil(() => said(app).includes("close"));
  expect(said(app).some((text) => text.startsWith("task:"))).toBe(false);
});

test("a bar that went with its task while the host answered goes on to nothing", async () => {
  const app = await open(fixture, { locale: "en-US" });
  await app.press("label:Slow host");
  await app.press("label:Archive");
  // Another task was opened from elsewhere meanwhile: the trail is gone and the bar with it.
  await app.press("label:Open another");
  await app.press("label:Answer");
  await app.wait(50);
  expect(said(app).some((text) => text.startsWith("task:"))).toBe(false);
  expect(said(app).includes("close")).toBe(false);
});
