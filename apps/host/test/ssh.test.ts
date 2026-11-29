/*
 * SSH hosts (`ssh/hosts.ts`, `ssh/run.ts`, `ssh/config.ts`, `ssh/failure.ts`, after orca), with
 * a fake `ssh` for the program: it writes down the arguments it is given, runs the remote
 * command with this machine's `sh` in a yard that stands for the host (so the scripts are run
 * as they are written, fence and quoting included), and fails as a plan tells it to. The
 * repositories on the "host" are real git, in a temporary directory; the user's own `~/.ssh`
 * is never read: the host is given a config directory of the test's own.
 */
import type {
  PlaceCapabilities,
  PlaceListing,
  PlaceResolved,
  ProjectResults,
  SshConfigHostResolved,
  SshFailureKind,
  SshHostResults,
  TaskResults,
} from "@eta/client-contracts";
import { WireError } from "@eta/client-contracts/wire";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { reads } from "./sentence";
import { refused, registryOf, until, World, type WorldOptions } from "./world";
import { CLAUDE } from "./world";

/** What the fake `ssh` does, as a test tells it; it is read before every call. */
interface Plan {
  /** Printed on stdout before the command's own output: a login banner. */
  banner?: string;
  /** Fail the next `times` connections with these words and this status. */
  fail?: { stderr: string; code: number; times: number };
  /** What `ssh -G` prints; `configError` makes it fail instead. */
  config?: string;
  configError?: string;
  /** How long to do nothing, in milliseconds: a host that does not answer. */
  sleep?: number;
  /** Say more than a command may. */
  flood?: boolean;
}

const WHO = ["-c", "user.name=Tests", "-c", "user.email=tests@example.invalid"];
const git = (cwd: string, ...args: string[]): string =>
  execFileSync("git", ["-C", cwd, ...WHO, ...args], {
    encoding: "utf8",
  }).trim();

/** The fake `ssh`, its plan, and the directory the user's config is read from. */
function fake(programDir: string, home: string) {
  const log = join(programDir, "calls.log");
  const plan = join(programDir, "plan.json");
  const configDir = join(programDir, "ssh-of-the-user");
  mkdirSync(configDir, { recursive: true });
  const program = join(programDir, "ssh");
  writeFileSync(
    program,
    `#!${process.execPath}
import { spawnSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
const LOG = ${JSON.stringify(log)}, PLAN = ${JSON.stringify(plan)}, HOME_DIR = ${JSON.stringify(home)};
const args = process.argv.slice(2);
appendFileSync(LOG, JSON.stringify(args) + "\\n");
let plan = {};
try { plan = JSON.parse(readFileSync(PLAN, "utf8")); } catch {}
if (args.includes("-G")) {
  process.stderr.write(plan.configError ?? "");
  process.stdout.write(plan.config ?? "");
  process.exitCode = plan.configError ? 255 : 0;
} else {
  if (plan.banner) process.stdout.write(plan.banner);
  if (plan.sleep) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, plan.sleep);
  if (plan.flood) process.stdout.write("x".repeat(2 * 1024 * 1024));
  if (plan.fail && plan.fail.times > 0) {
    plan.fail.times -= 1;
    writeFileSync(PLAN, JSON.stringify(plan));
    process.stderr.write(plan.fail.stderr);
    process.exitCode = plan.fail.code;
  } else {
    // What the host's login shell does with the command it is sent.
    const run = spawnSync("sh", ["-c", args.at(-1)], {
      cwd: HOME_DIR,
      encoding: "utf8",
      env: { HOME: HOME_DIR, PATH: process.env.PATH, LANG: "C" },
    });
    process.stdout.write(run.stdout ?? "");
    process.stderr.write(run.stderr ?? "");
    process.exitCode = run.status ?? 1;
  }
}
`,
  );
  chmodSync(program, 0o755);
  writeFileSync(plan, "{}");
  /** The arguments of every call; nothing, when there was none. */
  const calls = (): string[][] => {
    try {
      return readFileSync(log, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as string[]);
    } catch {
      return [];
    }
  };
  return {
    program,
    configDir,
    /** The arguments of every call, as ssh was given them. */
    calls,
    /** The connections so far: every call that was not `ssh -G`. */
    connections: (): string[][] =>
      calls().filter((args) => !args.includes("-G")),
    /** What the fake does from now on. */
    plan(next: Plan): void {
      writeFileSync(plan, JSON.stringify(next));
    },
  };
}

/** A repository with one commit on `main`. */
function repository(dir: string): void {
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "--quiet", "-b", "main");
  writeFileSync(join(dir, "README.md"), "# Repo\n");
  git(dir, "add", ".");
  git(dir, "commit", "--quiet", "-m", "First");
}

/** A home on the "host": a repository with a subdirectory, a plain folder, a hidden one, one with a space in its name, and a file. */
function usual(home: string): void {
  repository(join(home, "repo"));
  mkdirSync(join(home, "repo", "packages", "ui"), { recursive: true });
  mkdirSync(join(home, "srv", "site"), { recursive: true });
  mkdirSync(join(home, ".config"), { recursive: true });
  mkdirSync(join(home, "my docs"), { recursive: true });
  writeFileSync(join(home, "notes.txt"), "not a directory\n");
}

/** The user's config, as a test writes it where the host reads it. */
const CONFIG = `
# the user's own
Include conf.d/*
Host lab nas
  HostName 127.0.0.1
  User lab
  Port 2222
  IdentityFile ~/.ssh/id_lab
Host *.example
  User wildcard
Host !excluded concrete-b
  User someone
Match host "x*"
  User matched
Host after-match
  HostName after.example
`;

/** A connection that failed as ssh says it does, by kind: OpenSSH's own words. */
const FAILURES: Record<SshFailureKind, string> = {
  "host-key":
    "No ED25519 host key is known for [127.0.0.1]:2222 and you have requested strict checking.\nHost key verification failed.\n",
  auth: "lab@127.0.0.1: Permission denied (publickey).\n",
  refused: "ssh: connect to host 127.0.0.1 port 2223: Connection refused\n",
  "host-name":
    "ssh: Could not resolve hostname nope.invalid: Name or service not known\n",
  unreachable: "ssh: connect to host 10.9.8.7 port 22: No route to host\n",
  timeout: "ssh: connect to host 10.9.8.7 port 22: Connection timed out\n",
  other: "kex_exchange_identification: Connection closed by remote host\n",
};

/** A host on a scratch directory with the fake `ssh`, and a yard that stands for the computer it reaches. */
async function yard(
  options: { runs?: boolean; config?: string } = {},
  make: (home: string) => void = () => undefined,
) {
  const dir = mkdtempSync(join(tmpdir(), "setsuna-ssh-"));
  const home = join(dir, "the-host", "home");
  mkdirSync(home, { recursive: true });
  make(home);
  const ssh = fake(join(dir, "program"), home);
  writeFileSync(join(ssh.configDir, "config"), options.config ?? "");
  mkdirSync(join(ssh.configDir, "conf.d"), { recursive: true });
  writeFileSync(
    join(ssh.configDir, "conf.d", "one"),
    "Host included\n  HostName inc.example\n  Port 2200\n",
  );
  const world = await World.start({
    runtimes: registryOf(CLAUDE),
    taskRuns: options.runs ?? false,
    ssh: {
      program: ssh.program,
      // A config file and a known_hosts of the test's own.
      args: [
        "-F",
        join(ssh.configDir, "config"),
        "-o",
        "UserKnownHostsFile=/nowhere",
      ],
      configDir: ssh.configDir,
      runMs: 1_500,
    },
  });
  await world.follow("sshHosts");
  /** `~` in the config is under the directory the config is in. */
  const userHome = join(ssh.configDir, "..");
  const add = (args: Record<string, unknown>) =>
    world.call<SshHostResults["add"]>("sshHosts", "add", args);
  /** The lab, as most tests reach it. */
  const lab = (args: Record<string, unknown> = {}) =>
    add({ host: "lab", port: 2222, username: "lab", ...args });
  const test = (hostId: string) =>
    world.call<SshHostResults["test"]>("sshHosts", "test", { hostId });
  const addProject = (machineId: string, path: string, name?: string) =>
    world.call<ProjectResults["add"]>("projects", "add", {
      machineId,
      path,
      ...(name === undefined ? {} : { name }),
    });
  const close = async () => {
    await world.stop();
    rmSync(dir, { recursive: true, force: true });
  };
  return { dir, home, ssh, world, userHome, add, lab, test, addProject, close };
}

/** A key file that is there and is nobody's to read: that it is there is all the host may know of it. */
function keyFile(): { path: string; drop: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "setsuna-ssh-key-"));
  const path = join(dir, "id_lab");
  writeFileSync(path, "-----BEGIN OPENSSH PRIVATE KEY-----\nSECRET\n");
  chmodSync(path, 0o000);
  return { path, drop: () => rmSync(dir, { recursive: true, force: true }) };
}

describe("adding an SSH host", () => {
  it("takes what a person types, and refuses what is not a host, a port or an identity file", async () => {
    const { world, home, add, close } = await yard();
    try {
      const typed = await add({ host: "lab@box.example:2222" });
      expect(typed.existed).toBe(false);
      expect(typed.host).toMatchObject({
        host: "box.example",
        port: 2222,
        username: "lab",
        identityFile: "",
        proxyCommand: "",
        jumpHost: "",
        configHost: null,
        source: "manual",
        name: "lab@box.example",
        lastTest: null,
        home: null,
        os: null,
      });
      // It is a machine of its own, and not this one.
      const primary = world.client.state().targets.machines?.sections.list as
        | { id: string }[]
        | undefined;
      expect(typed.host.machineId).not.toBe(primary?.[0]?.id);
      expect(
        world.host.store.get<{ kind: string }>(
          "SELECT kind FROM machine WHERE id = ?",
          typed.host.machineId,
        ),
      ).toEqual({ kind: "ssh" });

      // An alias with a port beside it, `ssh://…`, and an address in brackets.
      expect(await add({ host: "nas:2200", name: "NAS" })).toMatchObject({
        existed: false,
        host: { host: "nas", port: 2200, username: "", name: "NAS" },
      });
      expect(await add({ host: "ssh://ada@far.example:2022/" })).toMatchObject({
        existed: false,
        host: {
          host: "far.example",
          port: 2022,
          username: "ada",
          name: "ada@far.example",
        },
      });
      expect(
        await add({ host: "[2001:db8::1]", username: "root" }),
      ).toMatchObject({
        host: {
          host: "2001:db8::1",
          port: 22,
          username: "root",
          name: "root@2001:db8::1",
        },
      });
      expect(world.sshHosts()).toHaveLength(4);
      // Adding connects to nothing.
      expect(world.sshHosts().every((one) => one.lastTest === null)).toBe(true);
      expect(
        world.host.store.value<number>(
          "SELECT COUNT(*) FROM machine WHERE kind = 'ssh'",
        ),
      ).toBe(4);

      await refused(add({ host: "   " }), "host_required");
      await refused(add({ host: "a b" }), "host_invalid");
      await refused(add({ host: "-oProxyCommand=anything" }), "host_invalid");
      await refused(add({ host: "box:99999" }), "port_invalid");
      await refused(add({ host: "box:abc" }), "port_invalid");
      await refused(add({ host: "box", port: 0 }), "port_invalid");
      await refused(add({ host: "box", port: 70_000 }), "port_invalid");
      await refused(
        add({ host: "box", username: "two words" }),
        "host_invalid",
      );
      await refused(
        add({ host: "box", identityFile: "id_ed25519" }),
        "identity_invalid",
      );
      await refused(
        add({ host: "box", identityFile: join(home, "no-such-key") }),
        "identity_missing",
      );
      // None of those left a host behind.
      expect(world.sshHosts()).toHaveLength(4);
    } finally {
      await close();
    }
  });

  it("looks an identity file up and never reads it", async () => {
    const key = keyFile();
    const { lab, test, ssh, close } = await yard();
    try {
      const { host } = await lab({ identityFile: key.path });
      expect(host.identityFile).toBe(key.path);
      expect((await test(host.id)).host.lastTest).toMatchObject({ ok: true });
      // What ssh is given is the path.
      expect(ssh.connections()[0]).toContain(key.path);
    } finally {
      await close();
      key.drop();
    }
  });

  it("is one host for one computer, port and user, however it is spelled", async () => {
    const { world, add, close } = await yard();
    try {
      const first = await add({
        host: "Box.Example",
        port: 2222,
        username: "Lab",
        name: "The box",
      });
      expect(first.existed).toBe(false);
      expect(
        await add({ host: "box.example", port: 2222, username: "lab" }),
      ).toMatchObject({
        existed: true,
        host: { id: first.host.id, name: "The box" },
      });
      // Another port or another user is another host.
      expect(
        (await add({ host: "box.example", port: 2223, username: "lab" }))
          .existed,
      ).toBe(false);
      expect(
        (await add({ host: "box.example", port: 2222, username: "root" }))
          .existed,
      ).toBe(false);
      expect(world.sshHosts()).toHaveLength(3);
      expect(
        world.host.store.value<number>(
          "SELECT COUNT(*) FROM machine WHERE kind = 'ssh'",
        ),
      ).toBe(3);
    } finally {
      await close();
    }
  });
});

describe("the user's ssh config", () => {
  it("lists its concrete aliases, following Includes and stopping at a Match, and says which are added", async () => {
    const { world, add, ssh, userHome, close } = await yard({ config: CONFIG });
    try {
      const listed = await world.call<SshHostResults["configHosts"]>(
        "sshHosts",
        "configHosts",
        {},
      );
      expect(listed.configPath).toBe(join(ssh.configDir, "config"));
      // In the file's order, an `Include` where it stands.
      expect(listed.hosts).toEqual([
        {
          alias: "included",
          hostname: "inc.example",
          port: 2200,
          username: "",
          alreadyAdded: false,
        },
        {
          alias: "lab",
          hostname: "127.0.0.1",
          port: 2222,
          username: "lab",
          identityFile: join(userHome, ".ssh", "id_lab"),
          alreadyAdded: false,
        },
        {
          alias: "nas",
          hostname: "127.0.0.1",
          port: 2222,
          username: "lab",
          identityFile: join(userHome, ".ssh", "id_lab"),
          alreadyAdded: false,
        },
        {
          alias: "concrete-b",
          hostname: "concrete-b",
          port: 22,
          username: "someone",
          alreadyAdded: false,
        },
        {
          alias: "after-match",
          hostname: "after.example",
          port: 22,
          username: "",
          alreadyAdded: false,
        },
      ]);
      // A host added for an alias, by hand and in any case, is that alias, added; and it is
      // said to be of the config.
      await add({ host: "LAB", port: 2222, username: "lab" });
      expect(world.sshHosts()[0]).toMatchObject({
        host: "LAB",
        configHost: "LAB",
        source: "manual",
      });
      const again = await world.call<SshHostResults["configHosts"]>(
        "sshHosts",
        "configHosts",
        {},
      );
      expect(again.hosts.map((one) => [one.alias, one.alreadyAdded])).toEqual([
        ["included", false],
        ["lab", true],
        ["nas", false],
        ["concrete-b", false],
        ["after-match", false],
      ]);
    } finally {
      await close();
    }
    // With no config there is nothing to list.
    const bare = await yard();
    try {
      writeFileSync(join(bare.ssh.configDir, "config"), "");
      expect(await bare.world.call("sshHosts", "configHosts", {})).toEqual({
        hosts: [],
        configPath: join(bare.ssh.configDir, "config"),
      });
      expect((await bare.lab()).host.configHost).toBeNull();
    } finally {
      await bare.close();
    }
  });

  it("fills a form from `ssh -G`, and only for an alias the config names", async () => {
    const { world, ssh, close } = await yard({ config: CONFIG });
    try {
      ssh.plan({
        config:
          "user lab\nhostname 127.0.0.1\nport 2222\nidentityfile ~/.ssh/id_lab\nidentityfile ~/.ssh/id_rsa\nproxyjump none\nproxycommand none\nidentitiesonly yes\n",
      });
      const resolved = await world.call<SshConfigHostResolved>(
        "sshHosts",
        "resolveConfigHost",
        { alias: "NAS" },
      );
      // The alias as the config spells it; `~` is the home the config is under.
      expect(resolved).toEqual({
        alias: "nas",
        hostname: "127.0.0.1",
        port: 2222,
        username: "lab",
        identityFiles: [
          join(ssh.configDir, "..", ".ssh", "id_lab"),
          join(ssh.configDir, "..", ".ssh", "id_rsa"),
        ],
        proxyCommand: "",
        jumpHost: "",
      });
      // What the program was given: the test's arguments first, then `-G`, then the alias.
      expect(ssh.calls()[0]).toEqual([
        "-F",
        join(ssh.configDir, "config"),
        "-o",
        "UserKnownHostsFile=/nowhere",
        "-G",
        "--",
        "nas",
      ]);
      await refused(
        world.call("sshHosts", "resolveConfigHost", { alias: "nope" }),
        "unknown_alias",
      );
      ssh.plan({ configError: "config: line 3: Bad configuration option\n" });
      await refused(
        world.call("sshHosts", "resolveConfigHost", { alias: "lab" }),
        "config_unresolved",
      );
    } finally {
      await close();
    }
  });

  it("imports aliases as the config describes them, and does not connect to them", async () => {
    const { world, ssh, userHome, close } = await yard({ config: CONFIG });
    try {
      const imported = await world.call<SshHostResults["importConfig"]>(
        "sshHosts",
        "importConfig",
        { aliases: ["nas", "included"] },
      );
      expect(imported.added).toBe(2);
      expect(imported.existed).toBe(0);
      expect(imported.hosts).toMatchObject([
        {
          host: "nas",
          configHost: "nas",
          source: "ssh-config",
          name: "lab@nas",
          port: 2222,
          username: "lab",
          identityFile: join(userHome, ".ssh", "id_lab"),
          lastTest: null,
        },
        {
          host: "included",
          configHost: "included",
          source: "ssh-config",
          name: "included",
          port: 2200,
          username: "",
          identityFile: "",
        },
      ]);
      const again = await world.call<SshHostResults["importConfig"]>(
        "sshHosts",
        "importConfig",
        { aliases: ["nas", "lab"] },
      );
      expect(again).toMatchObject({ added: 1, existed: 1 });
      expect(again.hosts.map((one) => one.host)).toEqual(["nas", "lab"]);
      await refused(
        world.call("sshHosts", "importConfig", { aliases: ["lab", "nope"] }),
        "unknown_alias",
      );
      expect(ssh.connections()).toEqual([]);
      expect(world.sshHosts()).toHaveLength(3);
    } finally {
      await close();
    }
  });
});

describe("connecting to a host", () => {
  it("is one ssh per command, in batch mode, trusting the user's known_hosts and learning nothing", async () => {
    const key = keyFile();
    const { world, lab, test, ssh, close } = await yard();
    try {
      const { host } = await lab({
        identityFile: key.path,
        proxyCommand: "nc %h %p",
        jumpHost: "jump@bastion",
      });
      expect((await test(host.id)).host.lastTest).toMatchObject({ ok: true });
      const at = ssh.connections()[0]!;
      // What a test puts first, so that nothing of the user's own is reached.
      expect(at.slice(0, 4)).toEqual([
        "-F",
        join(ssh.configDir, "config"),
        "-o",
        "UserKnownHostsFile=/nowhere",
      ]);
      // Nothing may prompt; the host's key is the user's own known_hosts', and nothing is
      // written to it; a connection is shared over a socket of the host's own directory.
      for (const pair of [
        "-T",
        "-o BatchMode=yes",
        "-o StrictHostKeyChecking=yes",
        "-o UpdateHostKeys=no",
        "-o ConnectTimeout=10",
        "-o ServerAliveInterval=15",
        "-o ServerAliveCountMax=3",
        "-o ControlMaster=auto",
        "-o ControlPersist=60",
      ])
        expect(at.join(" ")).toContain(pair);
      const socket = at.find((one) => one.startsWith("ControlPath="));
      expect(socket).toMatch(
        new RegExp(
          `^ControlPath=${escapeRegExp(join(world.dataDir, "ssh"))}/[0-9a-f]{16}$`,
        ),
      );
      // What the record says of the route, then the destination, then the one command.
      const end = at.indexOf("--");
      expect(at.slice(end - 10, end)).toEqual([
        "-p",
        "2222",
        "-l",
        "lab",
        "-i",
        key.path,
        "-J",
        "jump@bastion",
        "-o",
        "ProxyCommand=nc %h %p",
      ]);
      expect(at.slice(end, -1)).toEqual(["--", "lab"]);
      expect(at.at(-1)).toMatch(/^sh -c '/);
    } finally {
      await close();
      key.drop();
    }
  });

  it("dials a host that came from the config by its alias alone", async () => {
    const { world, ssh, close } = await yard({ config: CONFIG });
    try {
      await world.call("sshHosts", "importConfig", { aliases: ["lab"] });
      const { host } = await world.call<SshHostResults["test"]>(
        "sshHosts",
        "test",
        {
          hostId: world.sshHosts()[0]!.id,
        },
      );
      expect(host.lastTest).toMatchObject({ ok: true });
      const at = ssh.connections()[0]!;
      expect(at.slice(at.indexOf("--"), -1)).toEqual(["--", "lab"]);
      for (const flag of ["-p", "-l", "-i", "-J"])
        expect(at).not.toContain(flag);
      expect(at.some((one) => one.startsWith("ProxyCommand="))).toBe(false);
    } finally {
      await close();
    }
  });

  it("keeps what a connection said of the host, asking once", async () => {
    const { world, home, lab, test, ssh, close } = await yard({}, usual);
    try {
      const { host } = await lab();
      const after = await test(host.id);
      expect(after.host.lastTest).toMatchObject({ ok: true, failure: null });
      expect(after.host).toMatchObject({ home, os: "linux" });
      expect(world.sshHosts()[0]).toMatchObject({ home, os: "linux" });
      expect(ssh.connections()).toHaveLength(1);
      // The second command on the host does not ask again.
      await world.call<PlaceListing>("places", "list", {
        machineId: host.machineId,
      });
      expect(ssh.connections()).toHaveLength(2);
      // The command is the shortest that says where home is.
      expect(ssh.connections()[0]!.at(-1)).toContain("home=%s");
    } finally {
      await close();
    }
  });

  it("says why a connection failed, and what to do, for each way ssh fails", async () => {
    const { world, lab, test, ssh, close } = await yard();
    try {
      const { host } = await lab();
      for (const [kind, stderr] of Object.entries(FAILURES) as [
        SshFailureKind,
        string,
      ][]) {
        ssh.plan({ fail: { stderr, code: 255, times: 1 } });
        const after = await test(host.id);
        expect(after.host.lastTest).toMatchObject({
          ok: false,
          failure: { kind },
        });
        const failure = after.host.lastTest!.failure!;
        // A page shows the sentence and the step: one line, no code, no path at the start.
        expect(reads(failure.text), kind).toBe(true);
        expect(reads(`${failure.text} ${failure.next}`), kind).toBe(true);
        expect(world.sshHosts()[0]!.lastTest).toEqual(after.host.lastTest);
        expect(
          world.logs.some((line) =>
            line.includes(`[ssh] connection failed (${kind})`),
          ),
          kind,
        ).toBe(true);
      }
      // A connection that holds replaces the failure.
      ssh.plan({});
      expect((await test(host.id)).host.lastTest).toMatchObject({
        ok: true,
        failure: null,
      });
    } finally {
      await close();
    }
  });

  it("stops a command that does not answer in time, and one that says more than a command may", async () => {
    const { lab, test, ssh, close } = await yard();
    try {
      const { host } = await lab();
      ssh.plan({ sleep: 10_000 });
      const slow = await test(host.id);
      expect(slow.host.lastTest).toMatchObject({
        ok: false,
        failure: { kind: "timeout" },
      });
      expect(reads(slow.host.lastTest!.failure!.text)).toBe(true);
      ssh.plan({ flood: true });
      const loud = await test(host.id);
      expect(loud.host.lastTest).toMatchObject({
        ok: false,
        failure: { kind: "other" },
      });
      expect(loud.host.lastTest!.failure!.text).toContain(
        "more than could be read",
      );
    } finally {
      await close();
    }
  });

  it("reads what a command said after a login banner", async () => {
    const { world, home, lab, test, ssh, close } = await yard({}, usual);
    try {
      const { host } = await lab();
      ssh.plan({ banner: "Welcome to the lab, lab.\nLast login: yesterday\n" });
      expect((await test(host.id)).host).toMatchObject({
        home,
        lastTest: { ok: true },
      });
      const listing = await world.call<PlaceListing>("places", "list", {
        machineId: host.machineId,
      });
      expect(listing.path).toBe(home);
      expect(listing.entries.map((one) => one.name)).toEqual([
        ".config",
        "my docs",
        "repo",
        "srv",
      ]);
    } finally {
      await close();
    }
  });

  it("says so when there is no ssh to run", async () => {
    const dir = mkdtempSync(join(tmpdir(), "setsuna-ssh-"));
    const world = await World.start({
      runtimes: registryOf(CLAUDE),
      taskRuns: false,
      dataDir: join(dir, "data"),
      ssh: { program: join(dir, "no-such-ssh"), configDir: join(dir, "ssh") },
    });
    try {
      await world.follow("sshHosts");
      const { host } = await world.call<SshHostResults["add"]>(
        "sshHosts",
        "add",
        { host: "lab" },
      );
      const after = await world.call<SshHostResults["test"]>(
        "sshHosts",
        "test",
        { hostId: host.id },
      );
      expect(after.host.lastTest).toMatchObject({
        ok: false,
        failure: { kind: "other" },
      });
      expect(after.host.lastTest!.failure!.text).toContain(
        "ssh program is not on this machine",
      );
      expect(reads(after.host.lastTest!.failure!.text)).toBe(true);
    } finally {
      await world.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("on the host", () => {
  it("walks its folders from the home, marking the ones that hold a repository", async () => {
    const { home, lab, test, world, ssh, close } = await yard({}, usual);
    try {
      const { host } = await lab();
      await test(host.id);
      const machineId = host.machineId;
      expect(
        await world.call<PlaceCapabilities>("places", "capabilities", {
          machineId,
        }),
      ).toMatchObject({
        flavor: "posix",
        home,
        git: true,
        gh: "missing",
        mkdir: false,
        cloneParent: { path: home, display: "~" },
      });
      const root = await world.call<PlaceListing>("places", "list", {
        machineId,
      });
      expect(root).toMatchObject({
        path: home,
        display: "~",
        parent: { path: join(home, ".."), display: join(home, "..") },
        crumbs: [{ name: "~", path: home }],
        truncated: false,
        drives: [],
      });
      expect(
        root.entries.map((one) => [
          one.name,
          one.git,
          one.hidden,
          one.display,
          one.projectId,
        ]),
      ).toEqual([
        [".config", false, true, "~/.config", null],
        ["my docs", false, false, "~/my docs", null],
        ["repo", true, false, "~/repo", null],
        ["srv", false, false, "~/srv", null],
      ]);
      expect(root.entries[2]!.path).toBe(join(home, "repo"));
      const inside = await world.call<PlaceListing>("places", "list", {
        machineId,
        path: "~/my docs",
      });
      expect(inside).toMatchObject({
        path: join(home, "my docs"),
        display: "~/my docs",
        parent: { path: home, display: "~" },
        crumbs: [
          { name: "~", path: home },
          { name: "my docs", path: join(home, "my docs") },
        ],
        entries: [],
      });
      // The folder is one quoted word in the command, whatever is in its name.
      const command = ssh.connections().at(-1)!.at(-1)!;
      expect(command).toContain(`'${join(home, "my docs")}'`);
      expect(command).not.toContain(`cd ${join(home, "my docs")} `);
      // What is not there, and what is not a folder.
      await refused(
        world.call("places", "list", { machineId, path: "~/nope" }),
        "not_found",
      );
      await refused(
        world.call("places", "list", { machineId, path: "~/notes.txt" }),
        "not_directory",
      );
      await refused(
        world.call("places", "list", { machineId, path: "relative/thing" }),
        "not_absolute",
      );
    } finally {
      await close();
    }
  });

  it("resolves a typed path there, and does on it only what is reading", async () => {
    const { home, lab, test, world, close } = await yard({}, usual);
    try {
      const { host } = await lab();
      await test(host.id);
      const machineId = host.machineId;
      expect(
        await world.call<PlaceResolved>("places", "resolve", {
          machineId,
          path: "~/my docs/../srv/",
        }),
      ).toEqual({
        path: join(home, "srv"),
        display: "~/srv",
        exists: true,
        directory: true,
      });
      expect(
        await world.call<PlaceResolved>("places", "resolve", {
          machineId,
          path: "~/notes.txt",
        }),
      ).toMatchObject({ exists: true, directory: false });
      expect(
        await world.call<PlaceResolved>("places", "resolve", {
          machineId,
          path: "/nowhere/at/all",
        }),
      ).toMatchObject({ exists: false, directory: false });
      // Searching, making a directory, listing repositories and cloning are this machine's.
      for (const [action, args] of [
        ["search", { query: "srv" }],
        ["mkdir", { parent: "~", name: "made" }],
        ["repos", { query: "" }],
        ["clone", { url: "https://example.com/a.git", parent: "~" }],
      ] as const)
        await refused(
          world.call("places", action, { machineId, ...args }),
          "unsupported",
        );
      expect(
        await world.call("places", "remember", { machineId, path: "~/srv" }),
      ).toEqual({});
      // A machine that is neither this one nor an SSH host.
      await refused(
        world.call("places", "list", { machineId: "no-such-machine" }),
        "unknown_machine",
      );
    } finally {
      await close();
    }
  });

  it("adds a folder there as a project: a work tree by its root, a plain folder as itself", async () => {
    const { home, lab, test, addProject, world, close } = await yard({}, usual);
    try {
      const { host } = await lab();
      await test(host.id);
      // A subdirectory of a work tree is the work tree's root.
      const inside = await addProject(host.machineId, "~/repo/packages/ui");
      expect(inside.existed).toBe(false);
      expect(inside.project).toMatchObject({
        machineId: host.machineId,
        path: join(home, "repo"),
        name: "repo",
        git: true,
        display: "~/repo",
        kind: "project",
        archived: false,
        tasks: { total: 0, done: 0 },
      });
      await until(
        () => world.projects().some((one) => one.id === inside.project.id),
        "the list to show the project",
      );
      expect(await addProject(host.machineId, "~/repo")).toMatchObject({
        existed: true,
        project: { id: inside.project.id },
      });
      // A folder in no work tree is a project too, as itself.
      const plain = await addProject(host.machineId, "~/srv", "The site");
      expect(plain).toMatchObject({
        existed: false,
        project: {
          path: join(home, "srv"),
          name: "The site",
          git: false,
          display: "~/srv",
        },
      });
      expect(await addProject(host.machineId, "~/srv/site")).toMatchObject({
        existed: false,
        project: { path: join(home, "srv", "site"), name: "site", git: false },
      });
      // The listing of the home shows the project there.
      const root = await world.call<PlaceListing>("places", "list", {
        machineId: host.machineId,
      });
      expect(root.entries.find((one) => one.name === "repo")?.projectId).toBe(
        inside.project.id,
      );
      await refused(addProject(host.machineId, "~/nope"), "not_found");
      await refused(addProject(host.machineId, "~/notes.txt"), "not_directory");
      // Only `add` reaches a host: a conversation's directory is this machine's.
      await refused(
        world.call("projects", "create", {
          machineId: host.machineId,
          path: "~/srv",
        }),
        "unknown_machine",
      );
      await until(
        () =>
          world.projects().filter((one) => one.machineId === host.machineId)
            .length === 3,
        "the host's three projects",
      );
    } finally {
      await close();
    }
  });

  it("refuses a task and a conversation in a project on a host, in a sentence a page shows", async () => {
    const { lab, test, addProject, world, close } = await yard(
      { runs: true },
      usual,
    );
    try {
      const agent = await world.agent("Ada");
      const { host } = await lab();
      await test(host.id);
      const { project } = await addProject(host.machineId, "~/srv");
      const make = () =>
        world.call<TaskResults["create"]>("tasks", "create", {
          projectId: project.id,
          tasks: [{ title: "Tidy", assignee: agent.id }],
        });
      await refused(make(), "remote_project");
      const sentence = await make().then(
        () => "",
        (error: WireError) => error.message,
      );
      expect(reads(sentence)).toBe(true);
      expect(sentence).toContain("on this machine");
      await refused(
        world.call("conversations", "create", {
          projectId: project.id,
          agentIds: [agent.id],
        }),
        "remote_project",
      );
      expect(world.host.store.value<number>("SELECT COUNT(*) FROM task")).toBe(
        0,
      );
      expect(world.conversations()).toEqual([]);
    } finally {
      await close();
    }
  });

  it("forgets a host without touching what was its projects', which come back when it is added again", async () => {
    const { home, world, lab, test, addProject, close } = await yard({}, usual);
    try {
      const { host } = await lab({ name: "The lab" });
      await test(host.id);
      const { project } = await addProject(host.machineId, "~/srv");
      await until(
        () => world.projects().some((one) => one.id === project.id),
        "the list to show the project",
      );
      const removed = await world.call<SshHostResults["remove"]>(
        "sshHosts",
        "remove",
        {
          hostId: host.id,
        },
      );
      expect(removed).toEqual({
        hostId: host.id,
        machineId: host.machineId,
        projects: 1,
      });
      await until(
        () => !world.projects().some((one) => one.id === project.id),
        "the project to leave the list",
      );
      expect(world.sshHosts()).toEqual([]);
      // Recorded still, with its machine and its path; and nothing else is done with the machine.
      expect(
        world.host.store.all<{ machine_id: string; path: string }>(
          "SELECT machine_id, path FROM project WHERE id = ?",
          project.id,
        ),
      ).toEqual([{ machine_id: host.machineId, path: join(home, "srv") }]);
      expect(
        world.host.store.get<{ removed_at: number }>(
          "SELECT removed_at FROM ssh_host WHERE id = ?",
          host.id,
        )?.removed_at,
      ).toBeGreaterThan(0);
      await refused(
        world.call("places", "list", { machineId: host.machineId }),
        "unknown_machine",
      );
      await refused(
        world.call("sshHosts", "remove", { hostId: host.id }),
        "unknown_host",
      );
      // The same computer, port and user again: the same host, with what were its projects.
      const back = await lab({ name: "The lab, again" });
      expect(back).toMatchObject({
        existed: false,
        host: {
          id: host.id,
          machineId: host.machineId,
          name: "The lab, again",
        },
      });
      await until(
        () => world.projects().some((one) => one.id === project.id),
        "the project to come back",
      );
      expect(
        world.projects().find((one) => one.id === project.id),
      ).toMatchObject({ machineId: host.machineId });
    } finally {
      await close();
    }
  });
});

describe("changing a host", () => {
  it("keeps the last test for a name, and drops it for a new way to reach the host", async () => {
    const { world, home, add, lab, test, close } = await yard({}, usual);
    try {
      const { host } = await lab({ name: "The lab" });
      await test(host.id);
      const renamed = await world.call<SshHostResults["update"]>(
        "sshHosts",
        "update",
        {
          hostId: host.id,
          name: "The lab, renamed",
        },
      );
      expect(renamed.host).toMatchObject({
        name: "The lab, renamed",
        lastTest: { ok: true },
        home,
      });
      // Another way to it: what the last connection said is not known to hold.
      const moved = await world.call<SshHostResults["update"]>(
        "sshHosts",
        "update",
        {
          hostId: host.id,
          host: "lab@lab2",
          port: 2223,
          username: null,
        },
      );
      expect(moved.host).toMatchObject({
        host: "lab2",
        username: "lab",
        port: 2223,
        name: "The lab, renamed",
        lastTest: null,
        home: null,
      });
      // The name typed with the host is the user name, the port a field.
      const typed = await world.call<SshHostResults["update"]>(
        "sshHosts",
        "update",
        {
          hostId: host.id,
          host: "root@lab3:2200",
        },
      );
      expect(typed.host).toMatchObject({
        host: "lab3",
        username: "root",
        port: 2200,
        name: "The lab, renamed",
      });
      await refused(
        world.call("sshHosts", "update", { hostId: host.id, port: 0 }),
        "port_invalid",
      );
      await refused(
        world.call("sshHosts", "update", { hostId: "no-such-host" }),
        "unknown_host",
      );
      // Another host reaches that computer, port and user already.
      const other = await add({
        host: "other.example",
        port: 2200,
        username: "root",
      });
      await refused(
        world.call("sshHosts", "update", {
          hostId: host.id,
          host: "other.example",
        }),
        "host_exists",
      );
      expect(world.sshHosts()).toHaveLength(2);
      void other;
    } finally {
      await close();
    }
  });

  it("makes a host of the config one described by hand when how it is reached changes", async () => {
    const { world, ssh, close } = await yard({ config: CONFIG });
    try {
      await world.call("sshHosts", "importConfig", { aliases: ["lab"] });
      const id = world.sshHosts()[0]!.id;
      const moved = await world.call<SshHostResults["update"]>(
        "sshHosts",
        "update",
        {
          hostId: id,
          username: "root",
        },
      );
      expect(moved.host).toMatchObject({
        host: "lab",
        username: "root",
        source: "manual",
        configHost: "lab",
      });
      await world.call<SshHostResults["test"]>("sshHosts", "test", {
        hostId: id,
      });
      // Described by hand now: what the record says is passed to ssh.
      expect(ssh.connections()[0]).toContain("-l");
      expect(
        ssh.connections()[0]!.at(ssh.connections()[0]!.indexOf("-l") + 1),
      ).toBe("root");
    } finally {
      await close();
    }
  });
});

describe("what is kept", () => {
  it("holds no key: the state names a key by its path and the log names nothing of it", async () => {
    const key = keyFile();
    const { world, lab, test, ssh, close } = await yard();
    try {
      const { host } = await lab({
        identityFile: key.path,
        proxyCommand: "corkscrew proxy.internal 8080",
      });
      // A failure is logged too: that is when the most might be said.
      ssh.plan({
        fail: {
          stderr: "lab@127.0.0.1: Permission denied (publickey).\n",
          code: 255,
          times: 1,
        },
      });
      await test(host.id);
      ssh.plan({});
      await test(host.id);
      const log = world.logs.join("\n");
      const state = JSON.stringify(world.client.state());
      for (const text of [log, state]) {
        expect(text).not.toContain("SECRET");
        expect(text).not.toContain("BEGIN OPENSSH PRIVATE KEY");
      }
      // The log names neither the key nor the proxy; the state names the key by its path,
      // for the page to show, and the proxy command is the record's, as the form edits it.
      expect(state).toContain(key.path);
      expect(state).toContain("corkscrew");
      expect(log).not.toContain(key.path);
      expect(log).not.toContain("corkscrew");
    } finally {
      await close();
      key.drop();
    }
  });
});

const escapeRegExp = (text: string): string =>
  text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
