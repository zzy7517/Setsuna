import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/add-project.tsx";

type App = Awaited<ReturnType<typeof open>>;
/** The calls so far, each its own line as the fixture writes them. */
const calls = (app: App) => app.texts().flatMap((text) => text.split("\n"));
/** The arguments of the last call of `places.x` or `projects.x`, as the host was given them. */
const args = (app: App, name: string) => {
  const line = calls(app).findLast((text) => text.startsWith(`${name} `)) ?? "";
  return JSON.parse(line.slice(name.length + 1));
};
/** Every call of the places and the projects, in order; what the picker asks of the machine on
 * its own (what the machine can do) is left out. */
const order = (app: App) =>
  calls(app)
    .filter((text) => /^(places|projects)\./.test(text))
    .map((text) => text.split(" ")[0])
    .filter((name) => name !== "places.capabilities");

async function dialog(locale: "en-US" | "zh-CN" = "en-US") {
  const app = await open(fixture, { width: 1280, height: 800, locale });
  await app.press("label:Add project");
  await app.waitFor(
    locale === "zh-CN"
      ? "text:你想怎样添加项目？"
      : "text:How do you want to add it?",
  );
  return app;
}

test("browsing for a folder adds it as it is, and a folder that is a project already is said to be", async () => {
  const app = await dialog();
  await app.press("label:Browse for a folder");
  await app.waitFor("text:Search directories");
  await app.press("text:Search directories");
  await app.type("text:Search directories or enter a path", "/home/dev/notes");
  await app.press("text:Open this path");

  await app.waitUntil(() => app.texts().includes("Added: p-notes"));
  expect(order(app)).toEqual([
    "places.resolve",
    "projects.add",
    "places.remember",
  ]);
  expect(args(app, "projects.add")).toEqual({
    machineId: "m1",
    path: "/home/dev/notes",
  });
  // Where it was found is remembered, as a new conversation's picker does.
  expect(args(app, "places.remember")).toEqual({
    machineId: "m1",
    path: "/home/dev/notes",
  });
  await app.waitFor("id:toast");
  expect(app.texts()).toContain("Notes was added already");
  expect(app.shows("text:How do you want to add it?")).toBe(false);
});

test("cloning from a URL clones where the machine keeps clones, then adds what it left", async () => {
  const app = await dialog();
  await app.press("label:Clone from URL");
  await app.waitFor("text:Search repositories or paste a URL");
  await app.type(
    "text:Search repositories or paste a URL",
    "https://example.com/toolkit.git",
  );
  await app.press("text:toolkit");
  await app.waitFor("text:~/clones/toolkit");
  await app.press("text:~/clones/toolkit");

  await app.waitUntil(() => app.texts().includes("Added: p-toolkit"));
  expect(order(app)).toEqual([
    "places.clone",
    "projects.add",
    "places.remember",
  ]);
  expect(args(app, "places.clone")).toEqual({
    machineId: "m1",
    url: "https://example.com/toolkit.git",
    parent: "/home/dev/clones",
  });
  expect(args(app, "projects.add")).toEqual({
    machineId: "m1",
    path: "/home/dev/clones/toolkit",
  });
  await app.waitFor("id:toast");
  expect(app.texts()).toContain("Added Toolkit");
});

test("a clone that fails is said under the picker, and nothing is added", async () => {
  const app = await dialog();
  await app.press("label:Clone from URL");
  await app.waitFor("text:Search repositories or paste a URL");
  await app.type(
    "text:Search repositories or paste a URL",
    "file:///srv/unreachable.git",
  );
  await app.press("text:unreachable");
  await app.waitFor("text:~/clones/unreachable");
  await app.press("text:~/clones/unreachable");

  await app.waitFor("text:Git could not reach the repository.");
  expect(app.texts()).toContain("git exited with 128");
  expect(order(app)).toEqual(["places.clone"]);
  // Another folder can still be chosen, or the way back taken.
  expect(app.shows("label:Back")).toBe(true);
  await app.press("label:Back");
  await app.waitFor("text:unreachable");
});

test("a new project is made by the host under the parent of the place used last, its name checked there", async () => {
  const app = await dialog();
  await app.press("label:New project");
  await app.waitFor("text:Parent folder");
  expect(app.value("label:Parent folder")).toBe("/home/dev");
  expect(app.enabled("label:Create project")).toBe(false);
  // "Choose…" opens the folder picker, under a title of its own; Back returns to the form.
  await app.press("label:Choose…");
  await app.waitFor("text:Choose a parent folder");
  await app.press("label:Back");
  await app.waitFor("text:New project");
  expect(app.shows("label:Project name")).toBe(true);

  // The name is the host's to refuse, by its code; what it said stays under the form.
  await app.type("label:Project name", "bad/name");
  expect(app.enabled("label:Create project")).toBe(true);
  await app.press("label:Create project");
  await app.waitFor(
    'text:The name is one folder\'s name: no slash or control character in it, and not ".", ".." or ".git".',
  );
  expect(app.texts()).not.toContain("Added: p-");

  await app.clear("label:Project name");
  await app.type("label:Project name", "toolbox");
  await app.press("label:Create project");
  await app.waitUntil(() => app.texts().includes("Added: p-toolbox"));
  expect(args(app, "projects.createFresh")).toEqual({
    parent: "/home/dev",
    name: "toolbox",
  });
  expect(order(app)).toEqual(["projects.createFresh", "projects.createFresh"]);
  expect(app.texts()).toContain("Added Toolbox");
});

test("the parent a new project goes under can be chosen with the picker", async () => {
  const app = await dialog();
  await app.press("label:New project");
  await app.waitFor("text:Parent folder");
  await app.press("label:Choose…");
  await app.waitFor("text:Search directories");
  await app.press("text:Search directories");
  await app.type("text:Search directories or enter a path", "/srv");
  await app.press("text:Open this path");

  await app.waitFor("text:Parent folder");
  expect(app.value("label:Parent folder")).toBe("/srv");
  await app.type("label:Project name", "toolbox");
  await app.press("label:Create project");
  await app.waitUntil(() => app.texts().includes("Added: p-toolbox"));
  expect(args(app, "projects.createFresh")).toEqual({
    parent: "/srv",
    name: "toolbox",
  });
});

test("Back returns to the ways, and Cancel closes without adding anything", async () => {
  const app = await dialog();
  await app.press("label:New project");
  await app.waitFor("text:Parent folder");
  await app.press("label:Back");
  await app.waitFor("text:How do you want to add it?");
  await app.press("label:Cancel");
  await app.waitUntil(() => !app.shows("text:How do you want to add it?"));
  expect(order(app)).toEqual([]);
  // The fixture's line of what was added names nothing.
  expect(app.texts().find((text) => text.startsWith("Added: "))).toBe(
    "Added: ",
  );
});

test("the ways are said in the device's language", async () => {
  const app = await dialog("zh-CN");
  for (const text of [
    "浏览目录",
    "从 URL 克隆",
    "新建项目",
    "你想怎样添加项目？",
  ])
    expect(app.texts()).toContain(text);
  await app.press("label:新建项目");
  await app.waitFor("text:父目录");
  expect(app.shows("label:项目名称")).toBe(true);
  expect(app.shows("label:创建项目")).toBe(true);
});
