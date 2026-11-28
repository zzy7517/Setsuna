import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/project-detail.tsx";

type App = Awaited<ReturnType<typeof open>>;
const opened = async (app: App, name = "Notes") => {
  await app.waitFor("text:Notes");
  await app.press(`label:${name}`);
  await app.waitFor("text:Tasks by status");
};
/** The calls so far, each its own line as the fixture writes them. */
const calls = (app: App) => app.texts().flatMap((text) => text.split("\n"));
const hasCall = (app: App, call: string) => calls(app).includes(call);
const description = "label:Description";

test("the page tells what the project is and how its tasks stand, and saves what the user writes for the agents", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });
  await opened(app);
  expect(app.shows("text:~/notes")).toBe(true);
  expect(app.shows("text:Git repository")).toBe(true);
  expect(app.shows("text:1m")).toBe(true);
  expect(app.texts()).toContain(
    "Agents read this when a task of this project starts.",
  );
  for (const tile of ["To do 1", "Completed 1", "Backlog 0", "In progress 0"])
    expect(app.shows(`label:${tile}`)).toBe(true);
  // Nothing to save until something is written.
  expect(app.value(description)).toBe("Keep it short.");
  expect(app.shows("label:Save")).toBe(false);

  await app.type(description, " Say who runs it.");
  await app.press("label:Save");
  await app.waitUntil(() =>
    hasCall(
      app,
      'projects.update {"projectId":"p-notes","description":"Keep it short. Say who runs it."}',
    ),
  );
  await app.waitFor("id:toast");
  expect(app.texts()).toContain("Description saved");
  await app.waitUntil(() => !app.shows("label:Save"));

  // A refusal keeps what was written and says why; Cancel puts back what was saved.
  await app.type(description, " A secret.");
  await app.press("label:Save");
  await app.waitFor("text:The description is too long.");
  expect(app.value(description)).toBe(
    "Keep it short. Say who runs it. A secret.",
  );
  await app.press("label:Cancel");
  expect(app.value(description)).toBe("Keep it short. Say who runs it.");

  // Cleared, it is saved as empty, and the page says there is nothing yet.
  await app.clear(description);
  await app.press("label:Save");
  await app.waitUntil(() =>
    hasCall(app, 'projects.update {"projectId":"p-notes","description":""}'),
  );
  await app.waitFor(
    "text:Nothing yet. What you write here is told to the agents that take this project's tasks.",
  );
});

test("a project with no description and no task says so, as a plain folder", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });
  await opened(app, "Site");
  expect(app.shows("text:Plain folder")).toBe(true);
  expect(app.shows("text:1h")).toBe(true);
  expect(app.value(description)).toBe("");
  expect(app.shows("label:To do 1")).toBe(true);
  expect(app.shows("label:Completed 0")).toBe(true);
});

test("the Tasks tab is the board with this project's tasks alone, and a task made there belongs to the project", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });
  await opened(app);
  await app.press("label:Tasks");
  await app.waitFor("text:Write the notes");
  expect(app.shows("text:Tidy the notes")).toBe(true);
  expect(app.shows("text:Ship the site")).toBe(false);
  expect(app.shows("text:Orphan")).toBe(false);

  await app.press("label:New");
  await app.waitFor("label:Title");
  // No conversation is asked for: the task is the project's.
  expect(app.shows("label:In")).toBe(false);
  await app.type("label:Title", "Sum it up");
  await app.press("label:Create");
  await app.waitUntil(() =>
    app.texts().some((text) => text.startsWith("tasks.create ")),
  );
  const line = calls(app).find((text) => text.startsWith("tasks.create "))!;
  const args = JSON.parse(line.slice("tasks.create ".length));
  expect(args.projectId).toBe("p-notes");
  expect(args.conversationId).toBeUndefined();
  expect(args.tasks[0]).toMatchObject({ title: "Sum it up", assignee: "ada" });
  expect(args.status).toBe("todo");
});

for (const [width, height] of [
  [1280, 800],
  [390, 844],
] as const) {
  test(`the project can be renamed, removed (which only puts it away) and restored, at ${width}`, async () => {
    const app = await open(fixture, {
      width,
      height,
      locale: "en-US",
    });
    await opened(app);

    // Cancelled, the removal does nothing.
    await app.press("label:Project actions");
    await app.waitFor("label:Remove project");
    await app.press("label:Remove project");
    await app.waitFor("text:Remove this project?");
    expect(app.texts()).toContain(
      "It leaves the list. Nothing is deleted from the disk, and its tasks and conversations stay.",
    );
    await app.press("label:Cancel");
    await app.waitUntil(() => !app.shows("text:Remove this project?"));
    expect(app.shows("text:Tasks by status")).toBe(true);

    await app.press("label:Project actions");
    await app.press("label:Rename");
    await app.waitFor("text:Rename project");
    await app.clear("label:Name");
    await app.type("label:Name", "Notebook");
    await app.press("label:Save");
    await app.waitUntil(() =>
      hasCall(app, 'projects.update {"projectId":"p-notes","name":"Notebook"}'),
    );
    await app.waitFor("text:Notebook");

    // Removed, it leaves the list for the put away, where it is restored from its page.
    await app.press("label:Project actions");
    await app.press("label:Remove project");
    await app.waitFor("text:Remove this project?");
    await app.press("label:Remove project");
    await app.waitUntil(() =>
      hasCall(app, 'projects.update {"projectId":"p-notes","archived":true}'),
    );
    await app.waitFor("label:Add project");
    // It is of the put away now: not among the active, there among the archived.
    await app.press("label:Active");
    await app.waitFor("text:Site");
    expect(app.shows("text:Notebook")).toBe(false);
    await app.press("label:Archived");
    await app.waitFor("text:Notebook");
    await app.press("label:Notebook");
    await app.waitFor(
      "text:This project was removed. Restore it to see it in the list again.",
    );
    await app.press("label:Project actions");
    await app.waitFor("label:Restore project");
    await app.press("label:Restore project");
    await app.waitUntil(() =>
      hasCall(app, 'projects.update {"projectId":"p-notes","archived":false}'),
    );
    // Restored, it is of the active again: back on the list, under All.
    await app.press("label:Back");
    await app.waitFor("label:Add project");
    expect(app.shows("text:Notebook")).toBe(false);
    await app.press("label:All");
    await app.waitFor("text:Notebook");
    expect(app.shows("text:Site")).toBe(true);
  });
}

test("the page says it in Chinese", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "zh-CN",
  });
  await app.waitFor("text:Notes");
  await app.press("label:Notes");
  await app.waitFor("text:各状态的任务数");
  for (const text of [
    "概述",
    "任务",
    "描述",
    "这个项目的任务开始时，智能体会读到这段话。",
    "Git 仓库",
    "待办",
    "已完成",
  ])
    expect(app.texts()).toContain(text);
  expect(app.shows("label:项目操作")).toBe(true);
  expect(app.shows("label:待办 1")).toBe(true);
  expect(app.shows("label:已完成 1")).toBe(true);
});
