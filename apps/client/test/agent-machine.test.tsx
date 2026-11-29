import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/new-group.tsx";

type App = Awaited<ReturnType<typeof open>>;

/** The agent creator, where a host keeps connections to its SSH hosts. */
async function creator(urlScheme = "eta://fixture/agent") {
  const app = await open(fixture, {
    width: 1440,
    height: 1000,
    locale: "en-US",
    urlScheme,
  });
  await app.waitFor("label:Runs on");
  return app;
}

test("a new agent runs on this computer, or on an SSH host whose connection is up; one that is not up is no choice yet", async () => {
  const app = await creator();
  await app.press("label:Runs on");
  await app.waitFor("label:lab");
  expect(app.shows("label:studio")).toBe(true);
  // `nas` is refused, `box` not connected: neither is offered, and nothing says so.
  expect(app.shows("label:nas")).toBe(false);
  expect(app.shows("label:box")).toBe(false);
  expect(
    app.texts().some((text) => /refused|failed|not connected/i.test(text)),
  ).toBe(false);
  await app.press("label:lab");
  // Named on the field, as this computer was.
  await app.waitUntil(() => app.shows("text:lab"));
});

test("on a host that reaches its hosts for a command at a time, an agent runs on this computer alone", async () => {
  const app = await creator("eta://fixture/agent-phase2");
  await app.press("label:Runs on");
  await app.waitFor("label:studio");
  expect(app.shows("label:lab")).toBe(false);
  expect(app.shows("label:nas")).toBe(false);
});

test("when the machine asked for its runtimes is not connected, that is said by its name", async () => {
  const app = await creator("eta://fixture/refuse-agent-runtime");
  await app.press("label:Runs on");
  await app.press("label:lab");
  await app.waitUntil(() => app.shows("text:lab"));
  // The first ask was refused in silence; asking again says why.
  await app.press("label:Retry");
  await app.waitUntil(() =>
    app.texts().includes("lab isn't connected. Try again once it is."),
  );
  expect(
    app.texts().some((text) => text.includes("machine not connected")),
  ).toBe(false);
});
