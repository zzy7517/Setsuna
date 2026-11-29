import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/new-group.tsx";

type App = Awaited<ReturnType<typeof open>>;
const lines = (app: App) => app.texts().flatMap((text) => text.split("\n"));
const count = (app: App, name: string) =>
  lines(app).filter((line) => line.startsWith(`${name} `)).length;
const args = (app: App, name: string) => {
  const line = lines(app).findLast((text) => text.startsWith(`${name} `)) ?? "";
  return JSON.parse(line.slice(name.length + 1));
};
const opened = (app: App) =>
  lines(app)
    .find((line) => line.startsWith("Opened: "))
    ?.slice(8) ?? "";

async function page(
  options: {
    urlScheme?: string;
    locale?: "en-US" | "zh-CN";
    width?: number;
  } = {},
) {
  const app = await open(fixture, {
    width: options.width ?? 1440,
    height: 1000,
    locale: options.locale ?? "en-US",
    urlScheme: options.urlScheme ?? "eta://fixture/group",
  });
  await app.waitFor("label:New group");
  return app;
}
/** The dialog on its first step, from the sidebar. */
async function start(options: Parameters<typeof page>[0] = {}) {
  const app = await page(options);
  await app.press("label:New group");
  await app.waitFor(
    options.locale === "zh-CN" ? "text:添加项目…" : "text:Add project…",
  );
  return app;
}
/** A folder entered: a press, and the moment a second press would turn into choosing it. */
async function enter(app: App, name: string) {
  await app.press(`label:${name}`);
  await app.wait(300);
}

test("a group is made in a project: this computer's projects are the first step, with where they are", async () => {
  const app = await start();
  expect(app.texts()).toContain(
    "A group belongs to one project: pick the one its agents work in.",
  );
  expect(app.shows("label:Alpha")).toBe(true);
  expect(app.texts()).toContain("~/projects/alpha");
  // Added already is no bar: a group is made in it all the same.
  await app.press("label:Alpha");
  await app.waitFor("label:Ada");
  expect(app.shows("label:LabClaude")).toBe(false);
  expect(app.shows("label:NasCodex")).toBe(false);
  expect(app.texts()).toContain("Who works in this group?");
  // The first agent is ticked; a name is optional.
  expect(app.enabled("label:Start")).toBe(true);
  await app.type("label:Group name", "Planners");
  await app.press("label:Start");
  await app.waitUntil(() => count(app, "conversations.create") === 1);
  expect(args(app, "conversations.create")).toEqual({
    projectId: "p-local-alpha",
    name: "Planners",
    agentIds: ["a-ada"],
    stewardId: "a-ada",
  });
  await app.waitUntil(() => opened(app) === "c-1");
});

test("the list is filtered as typed, and says so when nothing matches", async () => {
  const app = await start();
  await app.type("label:Filter projects", "alp");
  await app.wait(400);
  expect(app.shows("label:Alpha")).toBe(true);
  await app.clear("label:Filter projects");
  await app.type("label:Filter projects", "zzz");
  await app.waitFor("text:No projects match 'zzz'.");
});

test("a project on an SSH host is reached by the host picker, and its agents alone are members", async () => {
  const app = await start();
  await app.press("label:Host");
  await app.press("label:lab");
  await app.waitUntil(() => !app.shows("label:lab"));
  // Nothing of that host is a project yet: said, with the way to add one.
  await app.waitFor(
    "text:No projects yet. Add one, and the group is made in it.",
  );
  await app.press("label:Add project…");
  await app.waitFor("label:Browse folder…");
  await app.press("label:Browse folder…");
  await app.waitFor("label:proj");
  await enter(app, "proj");
  await enter(app, "x");
  await app.press("label:Select folder");
  // Added on the lab, and the group goes on in it: its agent alone.
  await app.waitFor("label:LabClaude");
  expect(app.shows("label:Ada")).toBe(false);
  expect(app.texts()).toContain("X · ~/proj/x · lab");
  await app.press("label:Start");
  await app.waitUntil(() => count(app, "conversations.create") === 1);
  expect(args(app, "conversations.create")).toEqual({
    projectId: "p-m-lab-x",
    agentIds: ["a-lab"],
    stewardId: "a-lab",
  });
  await app.waitUntil(() => opened(app) === "c-1");
});

test("a host that is not up is connected where it is chosen, and its projects are listed once it is", async () => {
  const app = await start();
  await app.press("label:Host");
  await app.press("label:box");
  await app.waitUntil(() => count(app, "sshHosts.connect") === 1);
  await app.waitFor(
    "text:No projects yet. Add one, and the group is made in it.",
  );
});

test("from a project's page the project is picked already; Back closes, since there is no step before", async () => {
  const app = await page();
  await app.press("label:New group in alpha");
  await app.waitFor("label:Ada");
  expect(app.shows("label:Filter projects")).toBe(false);
  await app.press("label:Back");
  await app.waitUntil(() => !app.shows("label:Ada"));
});

test("what the host refuses is said, and the dialog stays with its members", async () => {
  const app = await start({ urlScheme: "eta://fixture/group-fail" });
  await app.press("label:Alpha");
  await app.waitFor("label:Ada");
  await app.press("label:Start");
  await app.waitUntil(() =>
    app.texts().includes("that machine runs no agent yet"),
  );
  expect(app.shows("label:Ada")).toBe(true);
  expect(opened(app)).toBe("");
});

test("in Chinese", async () => {
  const app = await start({ locale: "zh-CN" });
  expect(app.texts()).toContain(
    "群组属于一个项目：选一个，智能体在它的目录里干活。",
  );
  expect(app.shows("label:Alpha")).toBe(true);
  await app.press("label:Alpha");
  await app.waitFor("label:Ada");
  expect(app.texts()).toContain("谁在这个群里工作？");
  expect(app.shows("label:群组名称")).toBe(true);
  expect(app.enabled("label:开始")).toBe(true);
});

test("on a phone the two steps are a sheet, with a finger's rows", async () => {
  const app = await start({ width: 390 });
  expect(app.shows("label:Add project…")).toBe(true);
  await app.press("label:Alpha");
  await app.waitFor("label:Ada");
  expect(app.shows("label:LabClaude")).toBe(false);
  await app.press("label:Back");
  await app.waitFor("text:Add project…");
});
