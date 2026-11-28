import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/tasks-project-filter.tsx";

test("the Project filter keeps one project's tasks; the search and the archive's count follow it", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });
  await app.waitFor("text:Write the notes");
  expect(app.shows("text:Ship the site")).toBe(true);
  expect(app.shows("text:Orphan")).toBe(true);
  expect(app.shows("label:Project: All projects")).toBe(true);
  expect(app.shows("label:Archived 1")).toBe(true);

  await app.press("label:Project: All projects");
  await app.waitFor("label:Notes");
  await app.press("label:Notes");
  await app.waitFor("label:Project: Notes");
  expect(app.shows("text:Write the notes")).toBe(true);
  expect(app.shows("text:Tidy the notes")).toBe(true);
  expect(app.shows("text:Ship the site")).toBe(false);
  expect(app.shows("text:Orphan")).toBe(false);

  // The search is within the project; together they can hide every task, and both clear at once.
  await app.type("label:Search tasks", "ship");
  await app.waitFor("text:No tasks match “ship”");
  await app.press("label:Clear filters");
  await app.waitFor("text:Ship the site");
  expect(app.shows("label:Project: All projects")).toBe(true);

  // Another project: its tasks alone, and an archive of its own (here, empty).
  await app.press("label:Project: All projects");
  await app.press("label:Site");
  await app.waitFor("label:Project: Site");
  expect(app.shows("text:Ship the site")).toBe(true);
  expect(app.shows("text:Write the notes")).toBe(false);
  expect(app.shows("text:Orphan")).toBe(false);
  expect(app.shows("label:Archived 0")).toBe(true);
  await app.press("label:Archived 0");
  await app.waitFor("text:No archived tasks");
  await app.press("label:Archived 0");
  await app.waitFor("text:Ship the site");

  // Back to every project's.
  await app.press("label:Project: Site");
  await app.waitFor("label:All projects");
  await app.press("label:All projects");
  await app.waitFor("label:Project: All projects");
  await app.waitFor("text:Orphan");
});

test("the filter says it in Chinese", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "zh-CN",
  });
  await app.waitFor("text:Write the notes");
  await app.press("label:项目：全部项目");
  await app.waitFor("text:项目");
  await app.press("label:Notes");
  await app.waitFor("label:项目：Notes");
  expect(app.shows("text:Ship the site")).toBe(false);
});

test("on a phone the Project filter is a folder in the header", async () => {
  const app = await open(fixture, { width: 390, height: 844, locale: "en-US" });
  await app.waitFor("text:Write the notes");
  expect(app.shows("text:Ship the site")).toBe(true);
  await app.press("label:Project: All projects");
  await app.waitFor("label:Notes");
  await app.press("label:Notes");
  await app.waitFor("label:Project: Notes");
  expect(app.shows("text:Write the notes")).toBe(true);
  expect(app.shows("text:Ship the site")).toBe(false);
  expect(app.shows("text:Orphan")).toBe(false);
});
