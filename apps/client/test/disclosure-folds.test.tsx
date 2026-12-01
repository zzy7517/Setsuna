import { expect, open, test } from "nsh/test";

// The folds that became the Disclosure primitive (docs/DESIGN.md §12): each opens and closes from
// its head, the arrow before its name.

test("the Usage section of a task's page folds from its head, and unfolds again", async () => {
  const app = await open("./fixtures/task-usage.tsx", {
    width: 1440,
    height: 1400,
    locale: "en-US",
    platform: "web",
  });
  await app.waitFor("text:Release v1.0");
  // The head's summary line stays; what is under it goes.
  expect(app.texts()).toContain("4 runs · 1 without token data");
  expect(app.texts()).toContain("No token data");
  expect(app.accessibility("label:Usage")?.expanded).toBe(true);
  await app.press("label:Usage");
  expect(app.texts()).toContain("4 runs · 1 without token data");
  expect(app.texts()).not.toContain("No token data");
  expect(app.accessibility("label:Usage")?.expanded).toBe(false);
  await app.press("label:Usage");
  expect(app.texts()).toContain("No token data");
});

test("a status group of the task list folds from its head", async () => {
  const app = await open("./fixtures/tasks-project-filter.tsx", {
    width: 1440,
    height: 900,
    locale: "en-US",
  });
  await app.waitFor("text:Write the notes");
  await app.press("label:List");
  await app.press("label:Group tasks by");
  await app.press("label:Status");
  await app.waitFor("label:Completed 1");
  expect(app.texts()).toContain("Write the notes");
  await app.press("label:To do 4");
  // Folded: the Done group's task stays, the To do group's are gone.
  expect(app.texts()).toContain("Tidy the notes");
  expect(app.texts()).not.toContain("Write the notes");
  await app.press("label:To do 4");
  expect(app.texts()).toContain("Write the notes");
});
