import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/task-workspaces.tsx";

test("a task of several projects names its own worktree in each, a line a project", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });
  await app.waitFor("text:Notes · setsuna/task-4");
  const texts = app.texts();
  expect(texts).toContain("Site · setsuna/task-4-site");
  // Once in the fields and once in the rail, and never the one place beside them.
  expect(
    texts.filter((text) => text === "Notes · setsuna/task-4"),
  ).toHaveLength(2);
  expect(texts).not.toContain("setsuna/task-4");
});

test("a host older than several projects is drawn as the page always has", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
    urlScheme: "eta://fixture/old",
  });
  await app.waitFor("text:setsuna/task-4");
  const texts = app.texts();
  // Its one worktree, named alone, as a task in one project always was.
  expect(texts.filter((text) => text === "setsuna/task-4")).toHaveLength(2);
  expect(texts.some((text) => text.startsWith("Notes · "))).toBe(false);
  expect(texts.some((text) => text.startsWith("Site · "))).toBe(false);
});
