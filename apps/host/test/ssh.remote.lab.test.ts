/*
 * Setsuna's remote program against real sshd, on the lab's three throwaway machines: one with a
 * system Node (`lab`), one whose Node is where a version manager puts it (`labnvm`), and one with
 * no Node at all (`labnonode`), to which the host brings nodejs.org's build. From "connect" to a
 * command run on the machine through the daemon, the SSH connection killed, the connection made
 * again and the session read on from where the host left off, and the daemon stopped by the
 * disconnect: all of it here, against the real programs.
 *
 * The lab's coding CLIs are scripted ones (`apps/remote/test/fixtures/`), put on each machine by
 * the test beside the program: no real one is ever run. Skipped unless `SETSUNA_REMOTE_LAB` names
 * the lab's directory, which holds `ssh/remote-lab` (the three aliases, reached by the lab's key)
 * and `node/` (the official Node archive: served to the host from a listener of the test's own, so
 * that its curl is asked as it is of nodejs.org without the network; without it, the host fetches
 * it from there). The archive is kept where the host keeps it, under the data directory, whose
 * `node/` the host makes itself: nothing of the test's is there first.
 * Nothing of the user's own is read: the config is copied into a scratch directory with its
 * `UserKnownHostsFile` turned to a file of the test's own, and every ssh is given that copy.
 * Run it with no agent of the user's in reach:
 *   env -u SSH_AUTH_SOCK SETSUNA_REMOTE_LAB=<dir> pnpm exec vitest run apps/host/test/ssh.remote.lab.test.ts
 */
import { execFileSync, spawnSync } from "node:child_process";
import {
  createReadStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  NestedScan,
  PlaceListing,
  ProjectResults,
  SshConnection,
  SshConnectionStatus,
  SshHostResults,
  SshHostView,
} from "@eta/client-contracts";
import { describe, expect, it } from "vitest";
import { NODE_BUILDS, NODE_VERSION } from "../src/ssh/node-runtime";
import type { RemoteHello } from "../src/ssh/remote";
import { controlSocket } from "../src/ssh/run";
import { CLAUDE, registryOf, until, World } from "./world";

const LAB = process.env.SETSUNA_REMOTE_LAB;

/** How long the connections wait: the real ladder is minutes, and this needs to see the first rungs. */
const TIMINGS = {
  ladder: [500, 1_000, 2_000, 2_000, 3_000, 3_000, 3_000, 5_000, 5_000],
  stableMs: 60_000,
  askMs: 60_000,
  pollMs: 100,
  readyMs: 30_000,
};
/** How long a connection has to come up: the first time, the program and maybe Node are put on the machine. */
const UP_MS = 180_000;
/** Where the scripted runtime is put on each machine, beside the program. */
const FIXTURES = ".setsuna-remote/test";

/** A file of this computer's served over HTTP to this computer alone: what a listener of the test's own gives the host's curl, in nodejs.org's place. */
async function servedHere(
  file: string,
  name: string,
): Promise<{ dist: string; close: () => Promise<void> }> {
  const server = createServer((asked, answer) => {
    if (asked.url !== `/${name}`) {
      answer.statusCode = 404;
      answer.end();
      return;
    }
    answer.setHeader("content-type", "application/gzip");
    createReadStream(file).pipe(answer);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  return {
    dist: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/** The build the host sends, as its build says of it. */
function built(): { sha256: string } {
  const meta = JSON.parse(
    readFileSync(
      join(
        import.meta.dirname,
        "..",
        "..",
        "remote",
        "dist",
        "setsuna-remote.meta.json",
      ),
      "utf8",
    ),
  ) as { sha256: string };
  return meta;
}

/** A record of a session as the host read it. */
type Seen = {
  sessionId: string;
  seq: number;
  record: {
    body?: { events?: { kind: string }[]; native?: Record<string, unknown> };
  };
};
const eventsOf = (records: Seen[], sessionId: string): { kind: string }[] =>
  records
    .filter((one) => one.sessionId === sessionId)
    .flatMap((one) => one.record.body?.events ?? []);

/** A host on a scratch directory, reaching one machine of the lab the way its config says and nothing else. */
async function station(
  alias: string,
  options: { daemonArgs?: string[]; node?: boolean } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), "setsuna-remote-lab-"));
  const theirs = join(dir, "known_hosts-of-the-user");
  const config = join(dir, "config");
  writeFileSync(
    config,
    readFileSync(join(LAB!, "ssh", "remote-lab"), "utf8").replace(
      /^(\s*UserKnownHostsFile\s).*/m,
      `$1${theirs}`,
    ),
    { mode: 0o600 },
  );
  writeFileSync(theirs, "");
  const dataDir = join(dir, "data");
  mkdirSync(join(dataDir, "ssh"), { recursive: true, mode: 0o700 });
  writeFileSync(join(dataDir, "ssh", "known_hosts"), "", { mode: 0o600 });
  // The official archive, when the lab has it: served to the host from here, and checked by it
  // against its pinned checksum. Nothing is put under the data directory for it: the host makes
  // `node/` itself and fetches the archive into it, as on a first connection anywhere.
  const archive = NODE_BUILDS["linux-x64"]["tar.gz"].file;
  const release =
    options.node !== false && existsSync(join(LAB!, "node", archive))
      ? await servedHere(join(LAB!, "node", archive), archive)
      : null;
  const world = await World.start({
    dataDir,
    runtimes: registryOf(CLAUDE),
    taskRuns: false,
    ssh: {
      args: ["-F", config],
      configDir: dir,
      runMs: UP_MS,
      timings: TIMINGS,
      remote: {
        daemonArgs: [
          "--no-login-shell",
          "--idle-ms",
          "60000",
          ...(options.daemonArgs ?? []),
        ],
        node: {
          dir: join(dataDir, "node"),
          ...(release === null ? {} : { dist: release.dist }),
        },
        startMs: 120_000,
        pollMs: 250,
        remote: {
          sentinelMs: 30_000,
          requestMs: 60_000,
          keepaliveMs: 2_000,
          timeoutMs: 20_000,
        },
      },
    },
  });
  await world.follow("sshHosts");
  const call = <T>(action: string, args: unknown): Promise<T> =>
    world.call<T>("sshHosts", action, args);
  const connection = (hostId: string): SshConnection | undefined =>
    world.sshHosts().find((one) => one.id === hostId)?.connection;
  const details = async (hostId: string): Promise<string> =>
    (await call<SshHostResults["details"]>("details", { hostId })).log;
  const standing = async (
    hostId: string,
    status: SshConnectionStatus,
  ): Promise<SshConnection> => {
    await until(
      () => connection(hostId)?.status === status,
      `the connection to be ${status} (it reads ${connection(hostId)?.status}: ${await details(hostId)})`,
      UP_MS,
    );
    return connection(hostId)!;
  };
  /** The pid of the master the host keeps, as ssh itself says of it (`-O check`). */
  const masterPid = (host: SshHostView): number => {
    const socket = controlSocket(
      {
        host: host.host,
        port: host.port,
        username: host.username,
        identityFile: host.identityFile,
        proxyCommand: host.proxyCommand,
        jumpHost: host.jumpHost,
      },
      join(dataDir, "ssh"),
      "m-",
    );
    if (socket === null) throw new Error("no socket for the master");
    // ssh says it of the master on its stderr.
    const asked = spawnSync(
      "ssh",
      ["-F", config, "-S", socket, "-O", "check", "--", host.host],
      { encoding: "utf8" },
    );
    const pid = Number(/pid=(\d+)/.exec(`${asked.stdout}${asked.stderr}`)?.[1]);
    if (!Number.isInteger(pid))
      throw new Error(`no master on ${socket}: ${asked.stderr}`);
    return pid;
  };
  /** Something run on the machine directly, in a connection of the test's own, outside the host. */
  const direct = (script: string, input?: Buffer): string => {
    const run = spawnSync(
      "ssh",
      [
        "-F",
        config,
        "-o",
        "StrictHostKeyChecking=accept-new",
        "--",
        alias,
        script,
      ],
      {
        input,
        encoding: input === undefined ? "utf8" : undefined,
        maxBuffer: 16 * 1024 * 1024,
      },
    );
    if (run.status !== 0)
      throw new Error(
        `ssh ${alias}: ${script.slice(0, 80)} answered ${run.status}: ${run.stderr}`,
      );
    return run.stdout.toString();
  };
  /** The daemon's pid file on the machine: there while the daemon runs. */
  const daemonThere = (): boolean =>
    direct(
      "test -e ~/.setsuna-remote/run/agent-1.pid && printf yes || true",
    ).includes("yes");
  const halt = async (): Promise<void> => {
    await world.stop();
    await release?.close();
    rmSync(dir, { recursive: true, force: true });
  };
  return {
    world,
    dataDir,
    alias,
    call,
    connection,
    standing,
    details,
    masterPid,
    direct,
    daemonThere,
    halt,
  };
}

/** Put the scripted runtime on a machine and give git there an identity, as a person would once. */
function prepare(direct: (script: string, input?: Buffer) => string): void {
  const here = join(
    import.meta.dirname,
    "..",
    "..",
    "remote",
    "test",
    "fixtures",
  );
  direct(
    "git config --global user.name Lab; git config --global user.email lab@example.invalid; git config --global init.defaultBranch main; mkdir -p ~/.setsuna-remote/test",
  );
  for (const file of ["scripted-runtime.cjs", "scripted-cli.mjs"])
    direct(`cat > ${FIXTURES}/${file}`, readFileSync(join(here, file)));
}

describe.skipIf(LAB === undefined)(
  "the remote program against real sshd",
  { timeout: 600_000 },
  () => {
    it("is put on a machine with a Node of its own, runs a command there through the daemon, keeps a session through the connection's death, and is stopped by the disconnect", async () => {
      const s = await station("lab", {
        daemonArgs: [
          "--with-runtimes",
          `/home/lab/${FIXTURES}/scripted-runtime.cjs`,
        ],
      });
      try {
        // A clean machine: a daemon of an earlier run ended by its pid file, and the program's root gone.
        s.direct(
          `p=$(cut -d" " -f1 ~/.setsuna-remote/run/agent-1.pid 2>/dev/null); if [ -n "$p" ]; then kill "$p" 2>/dev/null; sleep 1; fi; rm -rf ~/.setsuna-remote`,
        );
        prepare(s.direct);
        // A repository on the machine, to find and to add as a project.
        s.direct(
          "rm -rf ~/repo ~/fresh; mkdir -p ~/repo/packages/ui; cd ~/repo && git init --quiet && git commit --quiet --allow-empty -m First",
        );
        const { sha256 } = built();
        const { hosts } = await s.call<SshHostResults["importConfig"]>(
          "importConfig",
          { aliases: ["lab"] },
        );
        const host = hosts[0]!;
        const records: Seen[] = [];
        s.world.host.ssh.watch(host.machineId, (method, params) => {
          if (method === "session.record")
            records.push(params as unknown as Seen);
        });
        // Connect: the program is put on the machine and joined, and the machine said of on the connection.
        await s.call("connect", { hostId: host.id });
        const up = await s.standing(host.id, "connected");
        expect(up).toMatchObject({
          stage: null,
          failure: null,
          remote: {
            version: sha256,
            nodeVersion: "v24.22.3",
            platform: "linux",
            arch: "x64",
            libc: "glibc",
          },
        });
        const log = await s.details(host.id);
        const said = (line: string): number => log.indexOf(line);
        expect(said("the machine: ")).toBeGreaterThan(0);
        expect(said("put ")).toBeGreaterThan(said("the machine: "));
        expect(said("the remote program is up")).toBeGreaterThan(said("put "));
        expect(said("connected in")).toBeGreaterThan(
          said("the remote program is up"),
        );
        // A command run on the machine through the daemon.
        const ssh = s.world.host.ssh;
        expect(
          await ssh.git(host.machineId, ["--version"], "/home/lab"),
        ).toMatchObject({
          code: 0,
          stdout: expect.stringMatching(/^git version /),
        });
        const hello = await ssh
          .requireProgram(host.machineId)
          .request<RemoteHello>("hello");
        expect(hello).toMatchObject({
          sha256,
          // (The system's node is a link: the daemon names it by where the link points.)
          execPath: expect.stringMatching(/^[^\s]*\/bin\/node$/),
          home: "/home/lab",
        });
        expect(hello.runtimes).toContain("scripted");
        // Its places and repositories, asked there; a new project made there.
        const listed = await s.world.call<PlaceListing>("places", "list", {
          machineId: host.machineId,
          path: "~",
        });
        expect(listed.entries.map((one) => one.name)).toEqual(
          expect.arrayContaining(["repo", ".setsuna-remote"]),
        );
        const scan = await s.world.call<NestedScan>("projects", "scanNested", {
          machineId: host.machineId,
          path: "~",
        });
        // (Whatever else the lab's home holds from earlier experiments is found too.)
        expect(scan.repositories.map((one) => one.path)).toContain(
          "/home/lab/repo",
        );
        const fresh = await s.world.call<ProjectResults["createFresh"]>(
          "projects",
          "createFresh",
          {
            machineId: host.machineId,
            parent: "~",
            name: "fresh",
          },
        );
        expect(fresh.project.path).toBe("/home/lab/fresh");
        expect(s.direct("git -C ~/fresh log --format=%s -1").trim()).toBe(
          "Initial commit",
        );
        // A session on the scripted CLI, a turn under way when the SSH connection is killed.
        const program = ssh.requireProgram(host.machineId);
        const { sessionId } = await program.startSession(
          {
            hostId: "task-lab",
            runtimeId: "scripted",
            installation: {
              kind: "available",
              via: "executable",
              command: hello.execPath,
              version: "0.0.0-test",
            },
            options: {
              cwd: "/home/lab",
              env: { SETSUNA_SCRIPT_TICK_MS: "40", SETSUNA_SCRIPT_COUNT: "80" },
            },
          },
          60_000,
        );
        await program.request("session.control", {
          sessionId,
          op: "prompt",
          args: { input: "over the real connection" },
        });
        await until(
          () =>
            eventsOf(records, sessionId).filter(
              (one) => one.kind === "text_delta",
            ).length >= 8,
          "the first pieces",
          30_000,
        );
        // The SSH connection is killed, as a lost one is: nothing is said to the machine.
        const missed = records.at(-1)!.seq;
        process.kill(s.masterPid(host), "SIGKILL");
        await s.standing(host.id, "reconnecting");
        await s.standing(host.id, "connected");
        // The session is the daemon's: it went on, and what came in between is replayed first.
        await until(
          () =>
            eventsOf(records, sessionId).some(
              (one) => one.kind === "turn_ended",
            ),
          "the turn to end",
          60_000,
        );
        const after = records
          .filter((one) => one.sessionId === sessionId && one.seq > missed)
          .map((one) => one.seq);
        expect(after[0]).toBe(missed + 1);
        expect(after).toEqual(after.map((_seq, at) => missed + 1 + at));
        expect(
          eventsOf(records, sessionId).filter(
            (one) => one.kind === "text_delta",
          ),
        ).toHaveLength(80);
        const again = ssh.requireProgram(host.machineId);
        const status = await again.request<{
          sessions: { sessionId: string; live: boolean }[];
          clients: { kind: string }[];
        }>("daemon.status");
        expect(status.sessions).toEqual([
          expect.objectContaining({ sessionId, live: true }),
        ]);
        expect(status.clients.map((one) => one.kind)).toEqual(["host"]);
        // The session ends by the host's word; the disconnect stops the daemon, and nothing of
        // Setsuna's is left running on the machine.
        await again.request("session.control", { sessionId, op: "dispose" });
        await s.call("disconnect", { hostId: host.id });
        await until(
          () => !s.daemonThere(),
          "the daemon to stop on the machine",
          30_000,
        );
        expect(
          s
            .direct(
              "ps -eo args | grep -c '[s]etsuna-remote.cjs daemon' || true",
            )
            .trim(),
        ).toBe("0");
        expect(await s.details(host.id)).toContain(
          "the remote program stopped: no session was alive in it",
        );
      } finally {
        await s.halt();
      }
    });

    it("finds the Node a version manager put where it is not on every PATH, and runs the program on it", async () => {
      const s = await station("labnvm", { node: false });
      try {
        const { hosts } = await s.call<SshHostResults["importConfig"]>(
          "importConfig",
          { aliases: ["labnvm"] },
        );
        const host = hosts[0]!;
        await s.call("connect", { hostId: host.id });
        const up = await s.standing(host.id, "connected");
        const { sha256 } = built();
        expect(up.remote).toMatchObject({
          version: sha256,
          nodeVersion: "v24.22.3",
        });
        // Debian's bash reads the user's rc for a command over ssh too, so the command's PATH has
        // it already; where it would not, the login shell's PATH is asked next.
        expect(await s.details(host.id)).toMatch(
          /Node v24\.22\.3 at \/home\/labnvm\/\.nvm\/versions\/node\/v24\.22\.3\/bin\/node|is on the login shell's PATH/,
        );
        const hello = await s.world.host.ssh
          .requireProgram(host.machineId)
          .request<RemoteHello>("hello");
        // (The nvm directory's node is a link to the machine's one binary: the daemon names it by where it is.)
        expect(hello.node).toBe("v24.22.3");
        expect(
          await s.world.host.ssh.git(
            host.machineId,
            ["--version"],
            "/home/labnvm",
          ),
        ).toMatchObject({ code: 0 });
        await s.call("disconnect", { hostId: host.id });
        await until(() => !s.daemonThere(), "the daemon to stop", 30_000);
      } finally {
        await s.halt();
      }
    });

    it("brings nodejs.org's Node to a machine that has none, and runs the program on it", async () => {
      const s = await station("labnonode");
      try {
        s.direct("rm -rf ~/.setsuna-remote");
        const { hosts } = await s.call<SshHostResults["importConfig"]>(
          "importConfig",
          { aliases: ["labnonode"] },
        );
        const host = hosts[0]!;
        await s.call("connect", { hostId: host.id });
        const up = await s.standing(host.id, "connected");
        const { sha256 } = built();
        expect(up).toMatchObject({
          failure: null,
          remote: {
            version: sha256,
            nodeVersion: `v${NODE_VERSION}`,
            platform: "linux",
            libc: "glibc",
          },
        });
        const log = await s.details(host.id);
        expect(log).toContain(
          "no Node.js 24 or later on the machine: bringing nodejs.org's tar.gz build for linux-x64",
        );
        // Fetched by the host's own curl into a directory the host made, checked by its checksum,
        // and nothing half-fetched left beside it.
        expect(readdirSync(join(s.dataDir, "node")).sort()).toEqual([
          NODE_BUILDS["linux-x64"]["tar.gz"].file,
        ]);
        expect(log).toContain("is unpacked there");
        expect(log).toContain("the remote program is up");
        const hello = await s.world.host.ssh
          .requireProgram(host.machineId)
          .request<RemoteHello>("hello");
        expect(hello.execPath).toMatch(
          /^\/home\/lab\/\.setsuna-remote\/runtimes\/node-[0-9a-f]{64}\/bin\/node$/,
        );
        expect(hello.node).toBe(`v${NODE_VERSION}`);
        expect(
          await s.world.host.ssh.git(
            host.machineId,
            ["--version"],
            "/home/lab",
          ),
        ).toMatchObject({
          code: 0,
          stdout: expect.stringMatching(/^git version /),
        });
        // The archive and what it unpacked to, and nothing else.
        expect(
          s.direct("ls ~/.setsuna-remote/runtimes").trim().split("\n"),
        ).toHaveLength(2);
        await s.call("disconnect", { hostId: host.id });
        await until(() => !s.daemonThere(), "the daemon to stop", 30_000);
        s.direct("rm -rf ~/.setsuna-remote");
      } finally {
        await s.halt();
      }
    });
  },
);
