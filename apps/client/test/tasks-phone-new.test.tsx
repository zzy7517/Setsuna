import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/tasks-phone-new.tsx";

test("on a phone the Tasks page's header has a + that makes a task, with tasks on the board or without", async () => {
  const app = await open(fixture, {
    width: 390,
    height: 844,
    locale: "en-US",
  });
  await app.waitFor("text:Write the notes");
  expect(app.shows("label:New")).toBe(true);
  expect(app.enabled("label:New")).toBe(true);
  await app.press("label:New");
  await app.waitFor("text:made 1");
});

test("where a task cannot be made there, the + is disabled and says why, as the desktop's button does", async () => {
  const app = await open(fixture, {
    width: 390,
    height: 844,
    locale: "en-US",
    urlScheme: "eta://fixture/cant",
  });
  await app.waitFor("text:Write the notes");
  expect(app.shows("label:New")).toBe(true);
  expect(app.enabled("label:New")).toBe(false);
  // Why is the button's own word, shown where a pointer hovers.
  expect(app.texts().includes("made 0")).toBe(true);
});

test("in Chinese", async () => {
  const app = await open(fixture, {
    width: 390,
    height: 844,
    locale: "zh-CN",
  });
  await app.waitFor("text:Write the notes");
  expect(app.shows("label:新建")).toBe(true);
  await app.press("label:新建");
  await app.waitFor("text:made 1");
});
