import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/add-project-ssh.tsx";

type App = Awaited<ReturnType<typeof open>>;
/** The calls so far, each its own line as the fixture writes them. */
const calls = (app: App) => app.texts().flatMap((text) => text.split("\n"));
/** The arguments of the last call of `places.x` or `projects.x`, as the host was given them. */
const args = (app: App, name: string) => {
  const line = calls(app).findLast((text) => text.startsWith(`${name} `)) ?? "";
  return JSON.parse(line.slice(name.length + 1));
};

async function dialog() {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });
  await app.press("label:Add project");
  await app.waitFor("text:How do you want to add it?");
  return app;
}

test("browsing offers the SSH hosts; on one, only browsing is a way, and the rest say so", async () => {
  const app = await dialog();
  await app.press("label:Browse for a folder");
  await app.waitFor("text:Search machines");
  for (const name of ["studio", "lab", "nas"])
    expect(app.shows(`label:${name}`)).toBe(true);

  await app.press("label:lab");
  await app.waitFor("label:Browse…");
  expect(app.enabled("label:Browse…")).toBe(true);
  for (const way of [
    "Search directories",
    "Clone from GitHub",
    "New directory",
  ]) {
    expect(app.enabled(`label:${way}`)).toBe(false);
    expect(
      app.texts().filter((text) => text.includes("can only be browsed")).length,
    ).toBe(3);
  }
  // What the host says the machine can do was asked for the host's machine.
  expect(args(app, "places.capabilities")).toEqual({ machineId: "m-lab" });
});

test("a folder walked to on an SSH host is added as the host's project", async () => {
  const app = await dialog();
  await app.press("label:Browse for a folder");
  await app.waitFor("text:Search machines");
  await app.press("label:lab");
  await app.waitFor("label:Browse…");
  await app.press("label:Browse…");
  await app.waitFor("label:repo");
  expect(app.texts()).toContain("notes");
  expect(args(app, "places.list")).toEqual({ machineId: "m-lab" });

  await app.press("label:repo");
  await app.waitFor("text:~/repo");
  expect(args(app, "places.list")).toEqual({
    machineId: "m-lab",
    path: "/home/lab/repo",
  });
  await app.press("label:Use this directory");
  await app.waitUntil(() => app.texts().includes("Added: p-repo"));
  expect(args(app, "projects.add")).toEqual({
    machineId: "m-lab",
    path: "/home/lab/repo",
  });
  await app.waitFor("id:toast");
  expect(app.texts()).toContain("Added Repo");
});

test("a host whose key is not trusted yet says so under the picker", async () => {
  const app = await dialog();
  await app.press("label:Browse for a folder");
  await app.waitFor("text:Search machines");
  await app.press("label:nas");
  await app.waitFor("label:Browse…");
  await app.waitFor(
    "text:The host's key is not in your known_hosts file, or it has changed, so the connection was stopped before signing in. Run ssh to this host once in a terminal, check the key it shows, and try again.",
  );
  // Back is a way out; nothing was listed on the host.
  expect(calls(app).some((line) => line.startsWith("places.list"))).toBe(false);
  await app.press("label:Back");
  await app.waitFor("text:Search machines");
});

test("cloning is this machine's: no SSH host is offered for it", async () => {
  const app = await dialog();
  await app.press("label:Clone from URL");
  await app.waitFor("text:Search repositories or paste a URL");
  // One machine, the local one: the page of the URL comes at once.
  expect(app.shows("label:lab")).toBe(false);
  expect(app.shows("text:Search machines")).toBe(false);
  expect(args(app, "places.capabilities")).toEqual({ machineId: "m1" });
});

test("a new project's folder is this machine's too", async () => {
  const app = await dialog();
  await app.press("label:New project");
  await app.waitFor("label:Parent folder");
  await app.press("label:Choose…");
  await app.waitFor("text:How do you want to add it?");
  expect(app.shows("label:lab")).toBe(false);
  expect(app.shows("label:Browse…")).toBe(true);
  expect(app.enabled("label:New directory")).toBe(true);
});
