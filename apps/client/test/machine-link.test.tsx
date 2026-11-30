import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/machine-link.tsx";

test("a run on an SSH machine is said to go on while the link to it is down: brought back by the host itself, or with the way to connect it", async () => {
  const reconnecting = await open(fixture, {
    width: 1440,
    height: 1000,
    locale: "en-US",
    urlScheme: "eta://fixture/relay",
  });
  await reconnecting.waitFor(
    "text:The connection to relay dropped; getting it back. The run goes on there, and its log catches up once it is back.",
  );
  // The host is bringing it back: nothing to press.
  expect(reconnecting.shows("label:Connect")).toBe(false);

  const down = await open(fixture, {
    width: 1440,
    height: 1000,
    locale: "en-US",
    urlScheme: "eta://fixture/box",
  });
  await down.waitFor(
    "text:box isn't connected. The run goes on there; its log shows once it is.",
  );
  await down.press("label:Connect");
  await down.waitUntil(() =>
    down.texts().some((line) => line.startsWith("sshHosts.connect ")),
  );
  expect(
    down.texts().find((line) => line.startsWith("sshHosts.connect ")),
  ).toBe('sshHosts.connect {"hostId":"s-box"}');
  // The run itself reads as going on, not as interrupted.
  expect(
    down
      .texts()
      .some((text) => /interrupted|Interrupted|中断/.test(text ?? "")),
  ).toBe(false);
});

test("a run of the task that has not begun waits for the link: said so, not as going on there", async () => {
  const app = await open(fixture, {
    width: 1440,
    height: 1000,
    locale: "en-US",
    urlScheme: "eta://fixture/box-queued",
  });
  await app.waitFor(
    "text:box isn't connected. The run starts there once it is.",
  );
  expect(
    app.texts().some((text) => (text ?? "").includes("goes on there")),
  ).toBe(false);
  const zh = await open(fixture, {
    width: 1440,
    height: 1000,
    locale: "zh-CN",
    urlScheme: "eta://fixture/relay-queued",
  });
  await zh.waitFor("text:到 relay 的连接断了，正在重连。连上后运行才开始。");
});

test("in Chinese, and on a phone", async () => {
  const app = await open(fixture, {
    width: 390,
    height: 844,
    locale: "zh-CN",
    urlScheme: "eta://fixture/relay",
  });
  await app.waitFor(
    "text:到 relay 的连接断了，正在重连。运行在那台机器上照常进行，连上后日志会补上来。",
  );
});

test("a conversation whose project is on an SSH machine says the same over its transcript, while its agents go on there", async () => {
  const app = await open("./fixtures/conversation-layout.tsx", {
    width: 1440,
    height: 900,
    locale: "en-US",
    urlScheme: "eta://fixture/machine-link",
  });
  await app.waitFor(
    "text:The connection to relay dropped; getting it back. Its agents go on working there; what they say arrives once it is back.",
  );
  // The host brings the link back itself: there is nothing to press, and the transcript stays.
  expect(app.shows("label:Connect")).toBe(false);
  expect(app.texts()).toContain("Pong.");
});
