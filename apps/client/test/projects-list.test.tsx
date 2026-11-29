import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/projects-list.tsx";

type App = Awaited<ReturnType<typeof open>>;
const at = (app: App, text: string) => app.texts().indexOf(text);

const desktop = (locale: "en-US" | "zh-CN" = "en-US") =>
  open(fixture, { width: 1280, height: 800, locale });

test("the list shows each project's name, path, kind, tasks and last change, the one that changed last first", async () => {
  const app = await desktop();
  await app.waitFor("text:Notes");
  const texts = app.texts();
  for (const head of ["Name", "Path", "Type", "Tasks", "Last activity"])
    expect(texts).toContain(head);
  // Notes changed last, then Site, then the one put away; the agent's home is no project.
  expect(at(app, "Notes")).toBeGreaterThanOrEqual(0);
  expect(at(app, "Notes")).toBeLessThan(at(app, "Site"));
  expect(at(app, "Site")).toBeLessThan(at(app, "Old thing"));
  expect(texts).not.toContain("Ada");
  for (const text of [
    "~/notes",
    "Git repository",
    "1 / 3 done",
    "~/site",
    "Plain folder",
    "No tasks",
    "/srv/old-thing",
    "2 / 2 done",
    "2h",
    "now",
  ])
    expect(texts).toContain(text);
  // A description is not the list's to show.
  expect(texts).not.toContain("Keep it short.");
});

test("the search looks at names and paths alone, and can be cleared", async () => {
  const app = await desktop();
  await app.waitFor("text:Notes");

  await app.type("label:Search projects", "notes");
  expect(app.shows("text:Notes")).toBe(true);
  expect(app.shows("text:Site")).toBe(false);
  expect(app.shows("text:Old thing")).toBe(false);

  await app.clear("label:Search projects");
  await app.type("label:Search projects", "srv");
  expect(app.shows("text:Old thing")).toBe(true);
  expect(app.shows("text:Notes")).toBe(false);

  // What only a description says finds nothing; the search is cleared from where it says so.
  await app.clear("label:Search projects");
  await app.type("label:Search projects", "kites");
  await app.waitFor("text:No projects match");
  expect(app.shows("label:Clear search")).toBe(true);
  await app.press("label:Clear search >> nth=0");
  await app.waitFor("text:Notes");
  expect(app.value("label:Search projects")).toBe("");
});

test("the scope shows all, the active, or the put away", async () => {
  const app = await desktop();
  await app.waitFor("text:Notes");

  await app.press("label:Archived");
  await app.waitFor("text:Old thing");
  expect(app.shows("text:Notes")).toBe(false);
  expect(app.shows("text:Site")).toBe(false);

  await app.press("label:Active");
  await app.waitFor("text:Notes");
  expect(app.shows("text:Old thing")).toBe(false);
  expect(app.shows("text:Site")).toBe(true);

  // Both together can hide every project; each is cleared from where it says so.
  await app.type("label:Search projects", "notes");
  await app.press("label:Archived");
  await app.waitFor("text:No projects match");
  await app.press("label:Show every project");
  await app.waitFor("text:Notes");
  expect(app.shows("text:Old thing")).toBe(false);
  // The search is still the search: cleared from its own place, every project is back.
  await app.press("label:Clear search >> nth=0");
  await app.waitFor("text:Old thing");
  expect(app.shows("text:Site")).toBe(true);
  await app.press("label:All");
  await app.waitFor("text:Old thing");
  expect(app.shows("text:Site")).toBe(true);
});

test("a row opens the project's page, whose Back returns to the list", async () => {
  const app = await desktop();
  await app.waitFor("text:Notes");
  await app.press("label:Site");
  await app.waitFor("text:Plain folder");
  expect(app.shows("text:~/site")).toBe(true);
  expect(app.shows("text:Git repository")).toBe(false);
  expect(app.shows("text:Last activity")).toBe(true);
  expect(app.shows("text:1h")).toBe(true);
  await app.press("label:Back");
  await app.waitFor("text:Last activity");
  expect(app.shows("text:Path")).toBe(true);
});

test("with no project at all the page says so, and its Add project opens the dialog on its start", async () => {
  const app = await desktop();
  await app.waitFor("text:Notes");
  await app.press("label:List none");
  await app.waitFor("text:No projects yet");
  // The empty state's button comes first; the header's opens the menu.
  await app.press("label:Add project >> nth=0");
  await app.waitFor("text:Add a project to get started.");
  expect(app.shows("label:Browse folder…")).toBe(true);
  expect(app.shows("label:Clone from URL…")).toBe(true);
  expect(app.shows("label:Create new project…")).toBe(true);
});

test("the header's Add project opens a menu of the three ways", async () => {
  const app = await desktop();
  await app.waitFor("text:Notes");
  await app.press("label:Add project");
  await app.waitFor("label:Browse folder…");
  expect(app.shows("label:Clone from URL…")).toBe(true);
  expect(app.shows("text:This computer")).toBe(true);
  expect(app.shows("text:Add a project to get started.")).toBe(false);
});

test("a tablet's table has the path under the name, with no column of its own", async () => {
  const app = await open(fixture, {
    width: 1024,
    height: 768,
    locale: "en-US",
  });
  await app.waitFor("text:Notes");
  expect(app.shows("text:Path")).toBe(false);
  expect(app.shows("text:~/notes")).toBe(true);
  expect(app.shows("text:1 / 3 done")).toBe(true);
});

test("a phone lists the projects in rows, with the search behind its button", async () => {
  const app = await open(fixture, {
    width: 390,
    height: 844,
    locale: "en-US",
  });
  await app.waitFor("text:Notes");
  expect(app.shows("text:Name or path")).toBe(false);
  expect(app.shows("text:Last activity")).toBe(false);
  for (const text of [
    "Git repository · now",
    "1/3",
    "~/site",
    "Plain folder · 1h",
  ])
    expect(app.texts()).toContain(text);

  await app.press("label:Search projects");
  await app.type("text:Name or path", "notes");
  expect(app.shows("text:Notes")).toBe(true);
  expect(app.shows("text:Site")).toBe(false);
  // The button that showed the search hides it, and the search with it.
  await app.press("label:Search projects");
  expect(app.shows("text:Name or path")).toBe(false);
  await app.waitFor("text:Site");

  await app.press("label:Archived");
  await app.waitFor("text:Old thing");
  expect(app.shows("text:Notes")).toBe(false);
});

test("the page says it in Chinese with the device", async () => {
  const app = await desktop("zh-CN");
  await app.waitFor("text:Notes");
  const texts = app.texts();
  for (const text of [
    "项目",
    "名称",
    "路径",
    "类型",
    "Git 仓库",
    "已完成 1 / 3",
    "普通目录",
    "还没有任务",
    "已归档",
    "全部",
    "未归档",
    "添加项目",
  ])
    expect(texts).toContain(text);
});
