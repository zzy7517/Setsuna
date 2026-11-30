import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/run-line.tsx";

test("a task in progress says its run is running only while it is; once stopped, failed or done, it says that instead", async () => {
  const app = await open(fixture, {
    width: 1440,
    height: 900,
    locale: "en-US",
  });
  await app.waitFor("text:Stopped mid-way");
  await app.waitFor("text:Failed outright");
  const texts = app.texts();
  // The running one and the one on an old host: running, for a minute now.
  expect(texts.filter((text) => text === "■ Running 1 min").length).toBe(2);
  // The others: how their run ended, in the task page's words, and never "running".
  expect(texts).toContain("Stopped");
  expect(texts).toContain("Failed");
  expect(texts).toContain("Done");
  expect(texts.filter((text) => /^■ Running/.test(text ?? "")).length).toBe(2);
  // The card says the run's state above its title.
  const stateAbove = (title: string) => texts[texts.indexOf(title) - 1];
  expect(stateAbove("Stopped mid-way")).toBe("Stopped");
  expect(stateAbove("Failed outright")).toBe("Failed");
  expect(stateAbove("Done without a word")).toBe("Done");
});

test("in Chinese", async () => {
  const app = await open(fixture, {
    width: 1440,
    height: 900,
    locale: "zh-CN",
  });
  await app.waitFor("text:Stopped mid-way");
  const texts = app.texts();
  expect(texts.filter((text) => text === "■ 运行中 1 分钟").length).toBe(2);
  const stateAbove = (title: string) => texts[texts.indexOf(title) - 1];
  expect(stateAbove("Stopped mid-way")).toBe("已停止");
  expect(stateAbove("Failed outright")).toBe("失败");
  expect(stateAbove("Done without a word")).toBe("已完成");
});
