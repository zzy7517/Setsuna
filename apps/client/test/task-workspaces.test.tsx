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
  // Under each, where that worktree is: under the host's data dir, not in the project.
  expect(
    texts.filter((text) => text === "/home/dev/worktrees/notes-4"),
  ).toHaveLength(2);
  expect(
    texts.filter((text) => text === "/home/dev/worktrees/site-4"),
  ).toHaveLength(2);
  expect(texts).not.toContain("/home/dev/notes");
});

test("a task that works in the project's directory says which, and where it is", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
    urlScheme: "eta://fixture/local",
  });
  await app.waitFor("text:Project directory");
  const texts = app.texts();
  // The place in a word, and under it the project's own directory: fields and rail, twice each.
  expect(texts.filter((text) => text === "Project directory")).toHaveLength(2);
  expect(texts.filter((text) => text === "/home/dev/notes")).toHaveLength(2);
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
  // And the directory that worktree is, twice, as the page says it for one project.
  expect(
    texts.filter((text) => text === "/home/dev/worktrees/notes-4"),
  ).toHaveLength(2);
});
