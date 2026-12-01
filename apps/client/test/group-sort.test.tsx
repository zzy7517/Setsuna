import type { App } from "nsh/test";
import { expect, open, test } from "nsh/test";

// The sidebar's groups in the three orders raft gave its channels: manual (dragged into place),
// recent (the last word first) and A to Z. Which one the list reads is kept on the device, so each
// test chooses the order it reads rather than trusting the last test's.

async function sidebar() {
  const app = await open("./fixtures/group-sort.tsx", {
    platform: "linux",
    width: 1024,
    height: 700,
    locale: "en-US",
  });
  await app.waitFor("label:Launch");
  return app;
}

/** Whether the list reads down the screen in this order. */
function reads(app: App, names: string[]): boolean {
  const at = names.map((name) => app.texts().indexOf(name));
  if (at.some((place) => place < 0)) return false;
  return at.every((place, index) => index === 0 || place > at[index - 1]!);
}

async function sortBy(app: App, order: string) {
  await app.press("label:Sort groups");
  await app.press(`label:${order}`);
}

test("the groups read newest first, by name, and as they were dragged", async () => {
  const app = await sidebar();
  await sortBy(app, "Recent");
  expect(reads(app, ["Launch", "Pricing page", "Docs"])).toBe(true);

  await sortBy(app, "A to Z");
  expect(reads(app, ["Docs", "Launch", "Pricing page"])).toBe(true);

  // Manual keeps no arrangement until one is dragged, so it reads as the list did.
  await sortBy(app, "Manual");
  expect(reads(app, ["Launch", "Pricing page", "Docs"])).toBe(true);
  // A row dropped past the one below it takes that place, and the list stays that way.
  await app.drag("label:Launch", { y: 80 });
  expect(reads(app, ["Pricing page", "Launch", "Docs"])).toBe(true);
  await app.press("label:Pricing page");
  expect(reads(app, ["Pricing page", "Launch", "Docs"])).toBe(true);
});

test("a sorted list takes no drag: only the manual one does", async () => {
  const app = await sidebar();
  await sortBy(app, "A to Z");
  await app.drag("label:Launch", { y: 80 });
  expect(reads(app, ["Docs", "Launch", "Pricing page"])).toBe(true);
});
