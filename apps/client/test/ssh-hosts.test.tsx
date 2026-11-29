import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/ssh-hosts.tsx";

type App = Awaited<ReturnType<typeof open>>;
/** The calls so far, each its own line as the fixture writes them. */
const calls = (app: App) => app.texts().flatMap((text) => text.split("\n"));
/** The arguments of the last call of `sshHosts.x`, as the host was given them. */
const args = (app: App, name: string) => {
  const line = calls(app).findLast((text) => text.startsWith(`${name} `)) ?? "";
  return JSON.parse(line.slice(name.length + 1));
};

/**
 * A popup is pressed once it has finished opening: while it moves, a press where its row is
 * going reaches what lies under it.
 */
async function settled(app: App, selector: string) {
  let last: string | undefined;
  await app.waitUntil(() => {
    const now = JSON.stringify(app.layout(selector));
    const still = now !== undefined && now === last;
    last = now;
    return still;
  });
}

/** The menu's rows come after the failure block's retry, when there is one under the other row. */
const inMenu = (label: string) => `label:${label} >> nth=1`;

async function machines(
  options: {
    width?: number;
    height?: number;
    locale?: "en-US" | "zh-CN";
    urlScheme?: string;
  } = {},
) {
  const app = await open(fixture, {
    width: options.width ?? 1440,
    height: options.height ?? 900,
    locale: options.locale ?? "en-US",
    urlScheme: options.urlScheme ?? "eta://fixture/settings",
  });
  await app.waitFor("text:studio");
  return app;
}

test("the section lists each SSH host with how it is reached, its key, and what the last connection came to", async () => {
  const app = await machines();
  await app.waitFor("text:SSH hosts");
  const texts = app.texts();
  const shown = texts.join("\n");
  for (const text of [
    "SSH hosts",
    "Add SSH host",
    "lab",
    "lab@lab",
    "Key: id_lab",
    "From ~/.ssh/config",
    "Linux",
    "/home/lab",
    "Connected",
    "Last tested",
    "nas",
    "admin@nas.local:2222",
    "Key: ssh agent",
    "Failed",
    // The host's own two sentences (`apps/host/src/ssh/failure.ts`), as the row shows them.
    "The host's key is not in your known_hosts file, or it has changed, so the connection was stopped before signing in.",
    "Run ssh to this host once in a terminal, check the key it shows, and try again.",
  ])
    expect(shown).toContain(text);
  // Each row has its actions; eta's ways of adding a machine are not this host's.
  expect(app.shows("label:Actions for lab")).toBe(true);
  expect(app.shows("label:Actions for nas")).toBe(true);
  expect(app.shows("label:Add machine")).toBe(false);
  expect(app.shows("label:Connect phone")).toBe(false);
  // The whole identity path is not the list's to show, only the file's name.
  expect(texts).not.toContain("/home/dev/.ssh/id_lab");
});

test("in Chinese", async () => {
  const app = await machines({ locale: "zh-CN" });
  await app.waitFor("text:SSH 主机");
  for (const text of [
    "添加 SSH 主机",
    "密钥：id_lab",
    "来自 ~/.ssh/config",
    "已连接",
    "连接失败",
  ])
    expect(app.texts().join("\n")).toContain(text);
});

test("a host without the section's op shows none of it", async () => {
  const app = await machines({ urlScheme: "eta://fixture/plain" });
  await app.waitFor("text:studio");
  expect(app.shows("text:SSH hosts")).toBe(false);
  expect(app.shows("label:Add SSH host")).toBe(false);
});

test("Test connection asks the host to connect once, and the row shows what came of it", async () => {
  const app = await machines();
  // From the row's menu, for the host that connected before.
  await app.press("label:Actions for lab");
  await app.waitFor(inMenu("Test connection"));
  await settled(app, inMenu("Test connection"));
  await app.press(inMenu("Test connection"));
  await app.waitUntil(() =>
    calls(app).some((line) => line.startsWith("sshHosts.test")),
  );
  expect(args(app, "sshHosts.test")).toEqual({ hostId: "s-lab" });
  // The row says what came of it.
  await app.waitUntil(() =>
    app.texts().some((text) => text.includes("/volume1")),
  );

  // Under a failure, the same is offered again right there.
  await app.press("label:Test connection >> nth=0");
  await app.waitUntil(
    () =>
      calls(app).filter((line) => line.startsWith("sshHosts.test")).length ===
      2,
  );
  expect(args(app, "sshHosts.test")).toEqual({ hostId: "s-nas" });
  await app.waitUntil(() => !app.texts().includes("Failed"));
  expect(app.texts().some((text) => text.includes("/volume1"))).toBe(true);
  expect(app.texts()).not.toContain(
    "The host's key is not in your known_hosts",
  );
  expect(app.texts()).toContain("admin@nas.local:2222");
});

test("Remove asks first, then forgets the host; nothing else is called", async () => {
  const app = await machines();
  /** Remove from the nas row's menu; the menu is opened when it is not open already. */
  const ask = async () => {
    if (!app.shows("label:Remove")) await app.press("label:Actions for nas");
    await app.waitFor("label:Remove");
    await settled(app, "label:Remove");
    await app.press("label:Remove");
    await app.waitFor("text:Forget this SSH host?");
  };
  await ask();
  // Cancelled, the host stays.
  await app.press("label:Cancel");
  await app.waitUntil(() => !app.texts().includes("Forget this SSH host?"));
  expect(app.texts()).toContain("admin@nas.local:2222");

  await ask();
  // The dialog's own Remove: the last one, under the question.
  const confirm = "label:Forget this SSH host? >> label:Remove";
  await app.waitFor(confirm);
  await settled(app, confirm);
  await app.press(confirm);
  await app.waitUntil(() => !app.texts().includes("admin@nas.local:2222"));
  expect(args(app, "sshHosts.remove")).toEqual({ hostId: "s-nas" });
  expect(app.texts()).toContain("lab@lab");
  // One project left with it, said in the singular.
  await app.waitFor("id:toast");
  expect(app.texts()).toContain("Forgot nas");
  expect(app.texts()).toContain(
    "Its 1 project left the list; it comes back if you add the host again.",
  );
});

test("once a host is forgotten, how many of its projects left the list is said", async () => {
  const app = await machines();
  await app.press("label:Actions for lab");
  await app.waitFor("label:Remove");
  await settled(app, "label:Remove");
  await app.press("label:Remove");
  const confirm = "label:Forget this SSH host? >> label:Remove";
  await app.waitFor(confirm);
  await settled(app, confirm);
  await app.press(confirm);
  await app.waitUntil(() => !app.texts().includes("lab@lab"));
  await app.waitFor("id:toast");
  // The count is the host's: it is known once the host is forgotten, and said then.
  expect(app.texts()).toContain("Forgot lab");
  expect(app.texts()).toContain(
    "Its 2 projects left the list; they come back if you add the host again.",
  );
});

test("a system is shown as people name the two usual ones, and otherwise as the host said it", async () => {
  const app = await machines({ urlScheme: "eta://fixture/settings-others" });
  await app.waitFor("text:SSH hosts");
  const shown = app.texts().join("\n");
  expect(shown).toContain("Linux · /home/lab");
  expect(shown).toContain("macOS · /Users/ada");
  // Not a guess at what else there is: the host's own word, lower-cased as it keeps it.
  expect(shown).toContain("freebsd · /home/ada");
  expect(shown).not.toContain("FreeBSD");
  // A host not reached yet has no system to show, and none is made up for it.
  expect(app.texts()).toContain("Key: ssh agent");
});

test("Advanced says what each of its two fields is", async () => {
  const app = await machines();
  await app.press("label:Add SSH host");
  await app.waitFor("label:Host or alias");
  // Closed until asked for.
  expect(
    app.texts().some((text) => text.includes("ssh runs this command")),
  ).toBe(false);
  await app.press("label:Advanced");
  await app.waitFor("label:Jump host");
  const shown = app.texts().join("\n");
  expect(shown).toContain(
    "ssh runs this command in a shell on this computer when it connects. Paste only one you understand.",
  );
  expect(shown).toContain(
    "Connect through this host instead (ssh -J). Leave the proxy command empty when you use it.",
  );
});

test("in Chinese, Advanced says the same", async () => {
  const app = await machines({ locale: "zh-CN" });
  await app.press("label:添加 SSH 主机");
  await app.waitFor("label:主机或别名");
  await app.press("label:高级");
  await app.waitFor("label:Jump host");
  const shown = app.texts().join("\n");
  expect(shown).toContain(
    "连接时 ssh 会在本机的 shell 里执行这条命令，只粘贴你看得懂的。",
  );
  expect(shown).toContain(
    "经由这台主机连过去（ssh 的 -J）。用它时不要填 ProxyCommand。",
  );
});

test("a proxy command beside a jump host is refused, in the host's own words", async () => {
  const app = await machines();
  await app.press("label:Add SSH host");
  await app.waitFor("label:Host or alias");
  await app.type("label:Host or alias", "edge");
  await app.press("label:Advanced");
  await app.waitFor("label:Jump host");
  await app.type("label:Proxy command", "nc %h %p");
  await app.type("label:Jump host", "bastion");
  await app.press("label:Add host");
  await app.waitFor(
    "text:a host is reached through a jump host or through a proxy command, not both",
  );
  // The form stays, as it does for anything the host refused.
  expect(app.shows("label:Host or alias")).toBe(true);
  expect(app.texts()).not.toContain("edge added");
});

test("an alias of ~/.ssh/config fills the form in, and the form adds a host", async () => {
  const app = await machines();
  await app.press("label:Add SSH host");
  await app.waitFor("label:Host or alias");
  expect(app.value("label:Port")).toBe("22");
  expect(app.enabled("label:Add host")).toBe(false);

  // The picker lists the config's aliases, saying which is added.
  await app.waitUntil(() =>
    calls(app).some((line) => line.startsWith("sshHosts.configHosts")),
  );
  await app.press("label:Fill in from ~/.ssh/config…");
  await app.waitFor("label:edge");
  expect(app.texts()).toContain("root@edge.example:22");
  expect(app.texts()).toContain("lab@127.0.0.1:22 · Added");
  expect(app.shows("label:Import 1 not added")).toBe(true);
  await app.press("label:edge");
  await app.waitUntil(() =>
    calls(app).some((line) => line.startsWith("sshHosts.resolveConfigHost")),
  );
  expect(args(app, "sshHosts.resolveConfigHost")).toEqual({ alias: "edge" });
  await app.waitUntil(() => app.value("label:Host or alias") === "edge");
  expect(app.value("label:Name")).toBe("edge");
  expect(app.value("label:Username")).toBe("root");
  expect(app.value("label:Port")).toBe("22");
  // The form leaves the identity file to the config's own keys, which it names.
  expect(app.value("label:Identity file")).toBe("");
  expect(app.texts()).toContain(
    "Keys in the config: /home/dev/.ssh/id_edge, /home/dev/.ssh/id_old",
  );
  expect(app.enabled("label:Add host")).toBe(true);

  // Advanced holds the proxy command and the jump host, closed until asked.
  expect(app.shows("label:Proxy command")).toBe(false);
  await app.press("label:Advanced");
  await app.waitFor("label:Jump host");
  await app.type("label:Jump host", "bastion");

  await app.press("label:Add host");
  await app.waitUntil(() =>
    calls(app).some((line) => line.startsWith("sshHosts.add")),
  );
  expect(args(app, "sshHosts.add")).toEqual({
    name: "edge",
    host: "edge",
    port: 22,
    username: "root",
    identityFile: "",
    proxyCommand: "",
    jumpHost: "bastion",
  });
  await app.waitUntil(() => !app.shows("label:Host or alias"));
  await app.waitFor("id:toast");
  expect(app.texts()).toContain("edge added");
});

test("a refused host is said in the dialog, and the form stays", async () => {
  const app = await machines();
  await app.press("label:Add SSH host");
  await app.waitFor("label:Host or alias");
  await app.type("label:Host or alias", "admin@nas.local:2222");
  await app.type("label:Identity file", "/nope/id");
  await app.press("label:Add host");
  await app.waitFor("text:There is no file at that path on this machine.");
  expect(app.shows("label:Host or alias")).toBe(true);
  expect(app.texts()).not.toContain("edge added");
});

test("a user and a port typed with the host fill the fields left as they were", async () => {
  const app = await machines();
  await app.press("label:Add SSH host");
  await app.waitFor("label:Host or alias");
  await app.type("label:Host or alias", "lab@127.0.0.1:2222");
  await app.press("label:Add host");
  await app.waitUntil(() =>
    calls(app).some((line) => line.startsWith("sshHosts.add")),
  );
  expect(args(app, "sshHosts.add")).toEqual({
    name: "",
    host: "127.0.0.1",
    port: 2222,
    username: "lab",
    identityFile: "",
    proxyCommand: "",
    jumpHost: "",
  });
  await app.waitUntil(() => app.texts().includes("lab@127.0.0.1:2222"));
});

test("on a phone the rows have their actions in a sheet, and the form is a page", async () => {
  const app = await machines({ width: 390, height: 844 });
  await app.waitFor("text:SSH hosts");
  expect(app.texts()).toContain("admin@nas.local:2222");
  expect(app.texts()).toContain("Failed");
  await app.press("label:Actions for nas");
  await app.waitFor("label:Test connection");
  expect(app.shows("label:Edit")).toBe(true);
  await app.press("label:Edit");
  await app.waitFor("label:Edit SSH host");
  expect(app.value("label:Host or alias")).toBe("nas.local");
  expect(app.value("label:Port")).toBe("2222");
  await app.press("label:Cancel");
  await app.waitUntil(() => !app.shows("label:Host or alias"));

  await app.press("label:Add SSH host");
  await app.waitFor("label:Add host");
  expect(app.value("label:Port")).toBe("22");
  expect(app.shows("label:Fill in from ~/.ssh/config…")).toBe(true);
});
