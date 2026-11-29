import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/projects-ssh.tsx";

const openAt = (
  width: number,
  height: number,
  locale: "en-US" | "zh-CN" = "en-US",
) => open(fixture, { width, height, locale });

test("the list says which SSH host a project is on, and says nothing for one on this machine", async () => {
  const app = await openAt(1280, 800);
  await app.waitFor("text:Repo");
  expect(app.shows("text:on lab")).toBe(true);
  expect(app.texts()).toContain("~/repo");
  // Only the remote one is marked.
  expect(app.texts().filter((text) => text === "on lab").length).toBe(1);
  expect(app.texts().some((text) => text === "This machine")).toBe(false);
});

test("in Chinese, and on a phone", async () => {
  const app = await openAt(390, 844, "zh-CN");
  await app.waitFor("text:Repo");
  expect(app.shows("text:在 lab 上")).toBe(true);
  expect(app.texts()).toContain("~/repo");
  // The description box of the remote project says, in Chinese, that no task reads it yet.
  await app.press("label:Repo");
  await app.waitFor("text:各状态的任务数");
  expect(app.texts()).toContain(
    "暂时没有任务会读到它：SSH 主机上的项目还不能开始任务。",
  );
  expect(app.texts()).toContain(
    "还没有内容。这里写的话会跟着项目留着，暂时没有任务会读到它。",
  );
  expect(app.texts()).not.toContain(
    "这个项目的任务开始时，智能体会读到这段话。",
  );
});

test("a remote project's page says where it is and that nothing starts there, with New closed", async () => {
  const app = await openAt(1280, 800);
  await app.waitFor("text:Repo");
  await app.press("label:Repo");
  await app.waitFor("text:Tasks by status");
  expect(app.shows("text:on lab")).toBe(true);
  expect(app.shows("text:~/repo")).toBe(true);
  expect(app.texts()).toContain(
    "This project is on the SSH host lab. Here you can rename it, change its description and put it away; tasks and conversations can only be started in projects on this machine.",
  );
  // The description box says that no task reads it yet, not that agents do when a task starts.
  expect(app.texts()).toContain(
    "No task reads this yet: tasks can't be started in a project on an SSH host.",
  );
  expect(app.texts()).toContain(
    "Nothing yet. What you write here is kept with the project; no task reads it yet.",
  );
  expect(app.texts()).not.toContain(
    "Agents read this when a task of this project starts.",
  );
  // Which machine it is on is a fact of the page.
  expect(app.texts()).toContain("Machine");
  expect(app.texts()).toContain("lab");
  expect(app.texts()).toContain(
    "This host can't start tasks in a project on an SSH host.",
  );
  expect(app.texts()).not.toContain("No tasks yet.");

  // The board: New is closed and says why; the empty board says the same, without a way to add one.
  await app.press("label:Tasks");
  await app.waitFor("label:New");
  expect(app.enabled("label:New")).toBe(false);
  expect(app.texts()).toContain(
    "This host can't start tasks in a project on an SSH host.",
  );
  expect(app.shows("label:New task")).toBe(false);
  expect(app.texts()).toContain("Create task in: ");
});

test("a project on this machine still gets its tasks", async () => {
  const app = await openAt(1280, 800);
  await app.waitFor("text:Site");
  await app.press("label:Site");
  await app.waitFor("text:Tasks by status");
  expect(app.shows("text:on lab")).toBe(false);
  expect(app.texts()).toContain("Machine");
  expect(app.texts()).toContain("This machine");
  // The description box is the one for a project tasks are started in.
  expect(app.texts()).toContain(
    "Agents read this when a task of this project starts.",
  );
  expect(app.texts()).not.toContain(
    "No task reads this yet: tasks can't be started in a project on an SSH host.",
  );
  expect(app.texts()).toContain("No tasks in this project yet.");
  await app.press("label:Tasks");
  await app.waitFor("label:New");
  expect(app.enabled("label:New")).toBe(true);
  expect(app.shows("label:New task")).toBe(true);
});
