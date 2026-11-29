/*
 * Setsuna's remote program on an SSH host, as the fake `ssh` of `sshyard.ts` stands for one
 * (`ssh/deploy.ts`, `ssh/remote.ts`, `ssh/hosts.ts`): put there by a connection, stage by stage,
 * and joined; the machine's places, repositories, new projects and worktrees asked of it there,
 * by the same code as this machine's; a session that outlives the connection it was opened on and
 * is read on from where the host left off; the Node brought to a machine that has none; and a
 * machine that cannot run the program, connected without it and saying why.
 *
 * The program runs on the "host" for real: the fake runs the scripts with this machine's `sh`
 * under the scratch home, so the daemon is a daemon, its files are files, and its sessions run
 * the scripted CLI (`apps/remote/test/fixtures/`), never a real one.
 */
import { execFileSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  CloneView,
  NestedScan,
  PlaceCapabilities,
  PlaceListing,
  PlaceResolved,
  PlaceSearchResult,
  ProjectResults,
  ReposResult,
  SshConnection,
} from "@eta/client-contracts";
import { section, until } from "./world";
import { reads } from "./sentence";
import { FENCE, repository, usual, yard } from "./sshyard";
import { sha256Of } from "../src/ssh/node-runtime";
import type { RemoteHello } from "../src/ssh/remote";
import { describe, expect, it } from "vitest";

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

const mode = (path: string): number => lstatSync(path).mode & 0o777;
const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/** The status and stage of a host's connection as they moved, until it is connected. */
async function stages(
  lab: Awaited<ReturnType<typeof yard>>,
  hostId: string,
): Promise<string[]> {
  const seen: string[] = [];
  for (;;) {
    const connection: SshConnection | undefined = lab.connection(hostId);
    const key = `${connection?.status}:${connection?.stage ?? "-"}`;
    if (seen.at(-1) !== key) seen.push(key);
    if (connection?.status === "connected") return seen;
    if (connection?.status === "error" || connection?.status === "auth-failed")
      throw new Error(
        `the connection ended as ${key}: ${(await lab.details(hostId)).log}`,
      );
    await sleep(5);
  }
}

/** The events of a session's records, flattened. */
type Seen = {
  sessionId: string;
  seq: number;
  record: {
    body?: {
      events?: { kind: string; text?: string }[];
      native?: Record<string, unknown>;
    };
  };
};
const eventsOf = (
  records: Seen[],
  sessionId: string,
): { kind: string; text?: string }[] =>
  records
    .filter((one) => one.sessionId === sessionId)
    .flatMap((one) => one.record.body?.events ?? []);

/** What the probe says of a machine that cannot run the program. */
const saysOf = (home: string, lines: string[]): string =>
  [FENCE, `home=${home}`, "os=Linux", "git=yes", ...lines].join("\n") + "\n";

describe("the remote program on an SSH host", { timeout: 120_000 }, () => {
  it("is put on the machine by a connection, stage by stage, and joined", async () => {
    const lab = await yard({}, usual);
    try {
      const { host } = await lab.lab();
      const { sha256 } = built();
      const seen = stages(lab, host.id);
      await lab.connect(host.id);
      const order = await seen;
      // Each stage in its turn, told on the connection, before it is connected.
      const at = (key: string): number => order.indexOf(key);
      expect(at("connecting:connecting")).toBeGreaterThanOrEqual(0);
      expect(at("deploying:probing")).toBeGreaterThan(
        at("connecting:connecting"),
      );
      expect(at("deploying:uploading")).toBeGreaterThan(
        at("deploying:probing"),
      );
      expect(at("deploying:starting")).toBeGreaterThan(
        at("deploying:uploading"),
      );
      expect(order.at(-1)).toBe("connected:-");
      const up = lab.connection(host.id)!;
      expect(up).toMatchObject({
        stage: null,
        failure: null,
        attempts: 0,
        remote: {
          version: sha256,
          nodeVersion: expect.stringMatching(/^v\d+\.\d+/),
          platform: "linux",
        },
      });
      // On the machine: the two files under the root, named by the build, and the daemon's own
      // files, each the user's alone.
      const root = join(lab.home, ".setsuna-remote");
      expect(readdirSync(join(root, "versions")).sort()).toEqual([
        `${sha256}.cjs`,
        `${sha256}.relay.cjs`,
      ]);
      expect(sha256Of(join(root, "versions", `${sha256}.cjs`))).toBe(sha256);
      expect(mode(join(root, "run"))).toBe(0o700);
      expect(mode(join(root, "run", "agent-1.sock"))).toBe(0o600);
      const pid = Number(
        readFileSync(join(root, "run", "agent-1.pid"), "utf8").split(" ")[0],
      );
      expect(pid).toBeGreaterThan(0);
      // Over the master, and in no connection of its own: the files through a command's input,
      // each checked there by its hash; the daemon started detached, with a clean environment
      // and nothing of the SSH session.
      expect(lab.ssh.alone()).toHaveLength(0);
      // The remote command as ssh was given it: `sh -c` and the script in one word, its quotes doubled.
      const scripts = lab.ssh
        .over()
        .map((one) => one.at(-1)!.replaceAll("'\\''", "'"));
      const sent = scripts.filter((one) => one.includes('cat > "$f.part"'));
      expect(sent).toHaveLength(2);
      for (const one of sent) expect(one).toContain("sha256sum");
      const start = scripts.find((one) => one.includes("'daemon'"))!;
      expect(start).toContain("trap '' HUP");
      expect(start).toContain("setsid");
      expect(start).toContain("env -i");
      expect(start).toContain('HOME="$HOME"');
      expect(start).toContain("</dev/null >>");
      expect(start).not.toContain("SSH_CLIENT");
      expect(start).not.toContain("SSH_ASKPASS");
      // Said in the Details, in order.
      const log = (await lab.details(host.id)).log;
      const said = (line: string): number => log.indexOf(line);
      expect(said("the machine: ")).toBeGreaterThan(0);
      expect(said("put ")).toBeGreaterThan(said("the machine: "));
      expect(said("the remote program is started there")).toBeGreaterThan(
        said("put "),
      );
      expect(said("the remote program is up")).toBeGreaterThan(
        said("the remote program is started there"),
      );
      expect(said("connected in")).toBeGreaterThan(
        said("the remote program is up"),
      );
      // Asked of itself: the build, and what it keeps.
      const hello = await lab.world.host.ssh
        .requireProgram(host.machineId)
        .request<RemoteHello>("hello");
      expect(hello).toMatchObject({
        sha256,
        protocol: 1,
        platform: "linux",
        home: lab.home,
      });
      expect(hello.runtimes).toContain("scripted");
      expect(hello.runtimes).not.toContain("pi");
    } finally {
      await lab.close();
    }
  });

  it("answers its places there, by the same code as this machine's", async () => {
    const lab = await yard({}, usual);
    try {
      const { world } = lab;
      const { host } = await lab.lab();
      await lab.connect(host.id);
      await lab.standing(host.id, "connected");
      const machineId = host.machineId;
      // Everything goes through the program: nothing more is asked of ssh.
      const asked = lab.ssh.over().length;
      // What gh is on the "host" is this machine's own business (the fake runs its scripts here).
      const capabilities = await world.call<PlaceCapabilities>(
        "places",
        "capabilities",
        {
          machineId,
        },
      );
      expect(capabilities).toEqual({
        flavor: "posix",
        home: lab.home,
        git: true,
        gh: expect.stringMatching(/^(missing|signed_out|ready)$/),
        mkdir: true,
        cloneParent: { path: lab.home, display: "~" },
      });
      expect(
        await world.call<PlaceResolved>("places", "resolve", {
          machineId,
          path: "~/my docs/../srv/",
        }),
      ).toEqual({
        path: join(lab.home, "srv"),
        display: "~/srv",
        exists: true,
        directory: true,
      });
      await expect(
        world.call("places", "resolve", {
          machineId,
          path: "relative/nothing",
        }),
      ).rejects.toMatchObject({ problem: { code: "not_absolute" } });
      const listed = await world.call<PlaceListing>("places", "list", {
        machineId,
        path: "~",
        files: true,
      });
      // As this machine's own listing gives them (`Places.list` there): by kind and name.
      expect(
        listed.entries
          .map((one) => [
            one.name,
            one.git,
            one.kind ?? "directory",
            one.hidden,
          ])
          .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
      ).toEqual(
        [
          [".config", false, "directory", true],
          // The program's own root, hidden, as it is on any machine it is put on.
          [".setsuna-remote", false, "directory", true],
          ["my docs", false, "directory", false],
          ["notes.txt", false, "file", false],
          ["repo", true, "directory", false],
          ["srv", false, "directory", false],
        ].sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
      );
      expect(listed.crumbs.map((one) => one.name)).toEqual(["~"]);
      // A folder is made there, and is there.
      expect(
        await world.call("places", "mkdir", {
          machineId,
          parent: "~",
          name: "made",
        }),
      ).toEqual({ path: join(lab.home, "made"), display: "~/made" });
      expect(existsSync(join(lab.home, "made"))).toBe(true);
      await expect(
        world.call("places", "mkdir", { machineId, parent: "~", name: "made" }),
      ).rejects.toMatchObject({ problem: { code: "exists" } });
      await expect(
        world.call("places", "mkdir", {
          machineId,
          parent: "~/nowhere",
          name: "x",
        }),
      ).rejects.toMatchObject({ problem: { code: "not_found" } });
      // Searching is the machine's own walk.
      const found = await world.call<PlaceSearchResult>("places", "search", {
        machineId,
        query: "srv",
      });
      expect(found.matches.map((one) => one.path)).toContain(
        join(lab.home, "srv"),
      );
      // Listing repositories is gh's there, as here: with none signed in, said as this machine says it.
      if (capabilities.gh !== "ready")
        expect(
          await world.call<ReposResult>("places", "repos", {
            machineId,
            query: "",
          }),
        ).toEqual({
          available: false,
          reason:
            capabilities.gh === "missing" ? "gh_missing" : "gh_signed_out",
        });
      // A clone runs there, its progress published here, and ends as this machine's does.
      const origin = join(lab.dir, "origin.git");
      repository(join(lab.dir, "seed"));
      execFileSync("git", [
        "clone",
        "--quiet",
        "--bare",
        join(lab.dir, "seed"),
        origin,
      ]);
      const started = await world.call<{ clone: CloneView }>(
        "places",
        "clone",
        {
          machineId,
          url: `file://${origin}`,
          parent: "~",
        },
      );
      expect(started.clone).toMatchObject({
        machineId,
        status: "running",
        target: { path: join(lab.home, "origin"), display: "~/origin" },
      });
      const clones = () =>
        section<CloneView[]>(world.client, "places", "clones") ?? [];
      await until(
        () =>
          clones().some(
            (one) => one.id === started.clone.id && one.status !== "running",
          ),
        "the clone to end",
      );
      const ended = clones().find((one) => one.id === started.clone.id)!;
      expect(ended.status).toBe("done");
      expect(ended.failure).toBeNull();
      expect(
        readFileSync(join(lab.home, "origin", "README.md"), "utf8"),
      ).toContain("Repo");
      // What cannot be cloned is the machine's answer, as a refusal here.
      await expect(
        world.call("places", "clone", {
          machineId,
          url: `file://${origin}`,
          parent: "~",
        }),
      ).rejects.toMatchObject({ problem: { code: "exists" } });
      expect(lab.ssh.over()).toHaveLength(asked);
      expect(lab.ssh.alone()).toHaveLength(0);
    } finally {
      await lab.close();
    }
  });

  it("finds the repositories of a folder there, adds a project by the root of its work tree, and makes a new project", async () => {
    const lab = await yard({}, (home) => {
      usual(home);
      // Git on the machine needs an identity to commit with.
      writeFileSync(
        join(home, ".gitconfig"),
        "[user]\n\tname = Lab\n\temail = lab@example.invalid\n",
      );
    });
    try {
      const { world, addProject } = lab;
      const { host } = await lab.lab();
      await lab.connect(host.id);
      await lab.standing(host.id, "connected");
      const machineId = host.machineId;
      const scan = await world.call<NestedScan>("projects", "scanNested", {
        machineId,
        path: "~",
      });
      expect(scan).toMatchObject({ itself: false, truncated: false });
      expect(scan.repositories.map((one) => one.path)).toEqual([
        join(lab.home, "repo"),
      ]);
      // The directory given is inside the work tree: the project is the root of it, as here.
      const added = await addProject(
        machineId,
        "~/repo/packages/ui",
        "The repo",
      );
      expect(added.project).toMatchObject({
        machineId,
        path: join(lab.home, "repo"),
        name: "The repo",
      });
      expect(added.existed).toBe(false);
      // A new project: a folder made there, a repository with one commit in it.
      const fresh = await world.call<ProjectResults["createFresh"]>(
        "projects",
        "createFresh",
        {
          machineId,
          parent: "~",
          name: "fresh",
        },
      );
      expect(fresh.project).toMatchObject({
        machineId,
        path: join(lab.home, "fresh"),
      });
      expect(fresh.existed).toBe(false);
      expect(
        execFileSync(
          "git",
          ["-C", join(lab.home, "fresh"), "log", "--format=%s", "-1"],
          { encoding: "utf8" },
        ).trim(),
      ).toBe("Initial commit");
      // Asking again is asking for that project.
      expect(
        (
          await world.call<ProjectResults["createFresh"]>(
            "projects",
            "createFresh",
            { machineId, parent: "~", name: "fresh" },
          )
        ).existed,
      ).toBe(true);
      // A name a folder cannot have, and a parent that is not there.
      await expect(
        world.call("projects", "createFresh", {
          machineId,
          parent: "~",
          name: "a/b",
        }),
      ).rejects.toMatchObject({ problem: { code: "name_invalid" } });
      await expect(
        world.call("projects", "createFresh", {
          machineId,
          parent: "~/nowhere",
          name: "x",
        }),
      ).rejects.toMatchObject({ problem: { code: "not_found" } });
      // A folder that is not there cannot be looked through.
      await expect(
        world.call("projects", "scanNested", { machineId, path: "~/nowhere" }),
      ).rejects.toMatchObject({ problem: { code: "not_found" } });
    } finally {
      await lab.close();
    }
  });

  it("runs git there and makes a task's worktree, as the host does here", async () => {
    const lab = await yard({}, usual);
    try {
      const { world } = lab;
      const { host } = await lab.lab();
      await lab.connect(host.id);
      await lab.standing(host.id, "connected");
      const ssh = world.host.ssh;
      expect(
        await ssh.git(
          host.machineId,
          ["status", "--porcelain"],
          join(lab.home, "repo"),
        ),
      ).toMatchObject({
        code: 0,
        stdout: "",
        missing: false,
        timedOut: false,
      });
      expect(
        await ssh.git(
          host.machineId,
          ["rev-parse", "--verify", "nope"],
          join(lab.home, "repo"),
        ),
      ).toMatchObject({ code: 128 });
      await expect(
        ssh.git(host.machineId, ["status"], "relative"),
      ).rejects.toMatchObject({ problem: { code: "remote_refused" } });
      const made = await ssh.worktree(host.machineId, "worktree.create", {
        projectPath: join(lab.home, "repo"),
        projectId: "p1",
        number: 3,
      });
      const path = join(
        lab.home,
        ".setsuna-remote",
        "worktrees",
        "p1",
        "task-3",
      );
      expect(made).toEqual({
        path,
        cwd: path,
        branch: "setsuna/task-3",
        created: true,
      });
      expect(existsSync(join(path, "README.md"))).toBe(true);
      expect(
        await ssh.worktree(host.machineId, "worktree.create", {
          projectPath: join(lab.home, "repo"),
          projectId: "p1",
          number: 3,
        }),
      ).toMatchObject({ created: false });
      expect(
        await ssh.worktree(host.machineId, "worktree.remove", {
          projectPath: join(lab.home, "repo"),
          path,
        }),
      ).toEqual({ result: "removed" });
      expect(existsSync(path)).toBe(false);
    } finally {
      await lab.close();
    }
  });

  it("keeps a session through the connection's death, and reads it on from where the host left off", async () => {
    const lab = await yard({}, usual);
    try {
      const { world } = lab;
      const { host } = await lab.lab();
      const ssh = world.host.ssh;
      const records: Seen[] = [];
      const closed: string[] = [];
      ssh.watch(host.machineId, (method, params) => {
        if (method === "session.record")
          records.push(params as unknown as Seen);
        if (method === "session.closed") closed.push(String(params.sessionId));
      });
      await lab.connect(host.id);
      await lab.standing(host.id, "connected");
      const first = ssh.requireProgram(host.machineId);
      const opened = await first.startSession(
        {
          hostId: "task-1",
          runtimeId: "scripted",
          installation: {
            kind: "available",
            via: "executable",
            command: process.execPath,
            version: "0.0.0-test",
          },
          options: {
            cwd: lab.home,
            env: { SETSUNA_SCRIPT_TICK_MS: "40", SETSUNA_SCRIPT_COUNT: "60" },
          },
        },
        30_000,
      );
      const sessionId = opened.sessionId;
      // What the CLI was started with: nothing of the SSH session, and nothing of the probe's.
      await until(
        () =>
          records.some((one) => one.record.body?.native?.path0 !== undefined),
        "the CLI's ready",
      );
      const ready = records.find(
        (one) => one.record.body?.native?.path0 !== undefined,
      )!.record.body!.native!;
      expect(ready.sshClient).toBeNull();
      expect(ready.probe).toBeNull();
      expect(
        await first.request("session.control", {
          sessionId,
          op: "prompt",
          args: { input: "over the connection" },
        }),
      ).toMatchObject({ kind: "accepted" });
      await until(
        () =>
          eventsOf(records, sessionId).filter(
            (one) => one.kind === "text_delta",
          ).length >= 5,
        "the first pieces",
      );
      // The connection goes, as a lost one does: the session is the daemon's, and goes on.
      const missed = records.at(-1)!.seq;
      lab.ssh.drop();
      await lab.standing(host.id, "reconnecting");
      await lab.standing(host.id, "connected");
      const second = ssh.requireProgram(host.machineId);
      expect(second).not.toBe(first);
      expect(second.sessions.get(sessionId)).toMatchObject({
        hostId: "task-1",
        dead: false,
      });
      await until(
        () =>
          eventsOf(records, sessionId).some((one) => one.kind === "turn_ended"),
        "the turn to end",
      );
      // What came while the connection was down was replayed first, then the rest, with no gap.
      const after = records
        .filter((one) => one.sessionId === sessionId && one.seq > missed)
        .map((one) => one.seq);
      expect(after[0]).toBe(missed + 1);
      expect(after).toEqual(after.map((_seq, at) => missed + 1 + at));
      expect(
        eventsOf(records, sessionId).filter((one) => one.kind === "text_delta"),
      ).toHaveLength(60);
      expect(closed).toEqual([]);
      const status = await second.request<{
        sessions: { sessionId: string; live: boolean }[];
        clients: unknown[];
      }>("daemon.status");
      expect(status.sessions).toEqual([
        expect.objectContaining({ sessionId, live: true }),
      ]);
      expect(status.clients).toHaveLength(1);
      // The same session is asked of again, and ends by the host's word: the daemon is then
      // stopped by the disconnect, with nothing left running on the machine.
      await second.request("session.control", { sessionId, op: "dispose" });
      await until(() => closed.includes(sessionId), "the closed notice");
      await lab.disconnect(host.id);
      const pidFile = join(lab.home, ".setsuna-remote", "run", "agent-1.pid");
      await until(() => !existsSync(pidFile), "the daemon to stop");
      expect((await lab.details(host.id)).log).toContain(
        "the remote program stopped: no session was alive in it",
      );
      expect(ssh.program(host.machineId)).toBeNull();
    } finally {
      await lab.close();
    }
  });

  it("keeps the daemon while a session is alive in it after a disconnect, and joins it again at the next connection", async () => {
    const lab = await yard({}, usual);
    try {
      const { world } = lab;
      const { host } = await lab.lab();
      const ssh = world.host.ssh;
      await lab.connect(host.id);
      await lab.standing(host.id, "connected");
      const first = ssh.requireProgram(host.machineId);
      const { sessionId } = await first.startSession(
        {
          hostId: "task-2",
          runtimeId: "scripted",
          installation: {
            kind: "available",
            via: "executable",
            command: process.execPath,
            version: "0.0.0-test",
          },
          options: { cwd: lab.home, env: {} },
        },
        30_000,
      );
      await first.request("session.control", {
        sessionId,
        op: "prompt",
        args: { input: "a turn that outlasts it" },
      });
      // Asked to stop with a session alive, the daemon keeps running: the work goes on.
      await lab.disconnect(host.id);
      expect((await lab.details(host.id)).log).toContain(
        "the remote program keeps running there",
      );
      const pidFile = join(lab.home, ".setsuna-remote", "run", "agent-1.pid");
      expect(existsSync(pidFile)).toBe(true);
      const pid = Number(readFileSync(pidFile, "utf8").split(" ")[0]);
      expect(() => process.kill(pid, 0)).not.toThrow();
      await lab.connect(host.id);
      await lab.standing(host.id, "connected");
      expect((await lab.details(host.id)).log).toContain(
        "the remote program is running there already",
      );
      const again = ssh.requireProgram(host.machineId);
      const status = await again.request<{
        sessions: { sessionId: string; live: boolean }[];
      }>("daemon.status");
      expect(status.sessions).toEqual([
        expect.objectContaining({ sessionId, live: true }),
      ]);
      // The session is read on from where the host left off, to the end of its turn.
      const records: Seen[] = [];
      ssh.watch(host.machineId, (method, params) => {
        if (method === "session.record")
          records.push(params as unknown as Seen);
      });
      await again.attach(sessionId);
      await until(
        () =>
          eventsOf(records, sessionId).some((one) => one.kind === "turn_ended"),
        "the turn to end",
      );
      await again.request("session.control", { sessionId, op: "dispose" });
      await lab.disconnect(host.id);
      await until(() => !existsSync(pidFile), "the daemon to stop");
    } finally {
      await lab.close();
    }
  });

  it("connects a machine that cannot run the program without it, and says why in a sentence", async () => {
    const lab = await yard();
    try {
      const { world } = lab;
      const { host } = await lab.lab();
      // A musl Linux with no Node: said by the probe, as a host that cannot be asked again would.
      lab.ssh.plan({
        says: saysOf(lab.home, [
          "arch=x86_64",
          "libc=musl",
          "node=none",
          "have=tar",
          "room=100000000",
          "daemon=none",
          "socket=no",
          "versions=",
          "runtimes=",
        ]),
      });
      await lab.connect(host.id);
      const up = await lab.standing(host.id, "connected");
      expect(up.remote).toBeNull();
      const text =
        "The machine runs Linux on musl (as Alpine does), for which Setsuna brings no Node.js, so its remote program cannot run there.";
      const next =
        "Install Node.js 22 or later on the machine (its own package will do), then connect again; its folders can be walked meanwhile.";
      expect(reads(text)).toBe(true);
      expect(reads(next)).toBe(true);
      expect((await lab.details(host.id)).log).toContain(text);
      expect(world.host.ssh.program(host.machineId)).toBeNull();
      // Its folders can still be walked (with `sh -c`, as in the second phase), and nothing else
      // is asked of it: what it lacks is the refusal, with the step in the detail.
      const refused = await world
        .call("projects", "scanNested", {
          machineId: host.machineId,
          path: "~",
        })
        .then(
          () => "",
          (error: {
            message: string;
            problem: { code: string; params?: Record<string, string> };
          }) =>
            `${error.problem.code}: ${error.message} / ${error.problem.params?.detail ?? ""}`,
        );
      expect(refused).toBe(`unsupported: ${text} / ${next}`);
      expect(() => world.host.ssh.requireProgram(host.machineId)).toThrow(text);
    } finally {
      await lab.close();
    }
  });

  it("brings Node to a machine that has none, checked by its checksum, sent once", async () => {
    // The login shell of this machine may put a Node on its PATH: then the machine is not one without.
    let loginHasNode = true;
    try {
      execFileSync("/bin/sh", ["-lc", "command -v node"], { stdio: "ignore" });
    } catch {
      loginHasNode = false;
    }
    if (loginHasNode) return;
    // A Node of the test's: an archive of the shape nodejs.org's, whose node is this machine's.
    const fixture = mkdtempSync(join(tmpdir(), "setsuna-node-fixture-"));
    const name = `node-v24.22.3-linux-x64`;
    mkdirSync(join(fixture, name, "bin"), { recursive: true });
    writeFileSync(
      join(fixture, name, "bin", "node"),
      `#!/bin/sh\nexec ${process.execPath} "$@"\n`,
      { mode: 0o755 },
    );
    writeFileSync(
      join(fixture, name, "README.md"),
      "a stand-in for nodejs.org's build\n",
    );
    const archive = join(fixture, "node-fixture.tar.gz");
    execFileSync("tar", ["-czf", archive, "-C", fixture, name]);
    const sum = sha256Of(archive);
    // A "host" with the tools the deploy needs and no node on its PATH.
    const tools = join(fixture, "tools");
    mkdirSync(tools);
    for (const tool of [
      "sh",
      "git",
      "tar",
      "sha256sum",
      "setsid",
      "env",
      "dirname",
      "basename",
      "cat",
      "mv",
      "mkdir",
      "chmod",
      "ls",
      "tr",
      "awk",
      "df",
      "uname",
      "getconf",
      "grep",
      "wc",
      "id",
      "rm",
      "cut",
      "sleep",
      "cp",
    ])
      symlinkSync(
        execFileSync("sh", ["-c", `command -v ${tool}`], {
          encoding: "utf8",
        }).trim(),
        join(tools, tool),
      );
    // The fetch of the test's: asked for the archive, and gives it.
    const fetch = join(fixture, "curl");
    const askedLog = join(fixture, "asked.log");
    writeFileSync(
      fetch,
      `#!/bin/sh
out=""; url=""
while [ $# -gt 0 ]; do case "$1" in --output) out="$2"; shift;; *.tar.gz|*.tar.xz) url="$1";; esac; shift; done
printf '%s\\n' "$url" >> ${askedLog}
cp ${archive} "$out"
`,
      { mode: 0o755 },
    );
    const lab = await yard(
      {
        node: {
          dir: join(fixture, "kept"),
          fetch,
          dist: "https://nodejs.invalid/dist/v24.22.3",
          builds: {
            "linux-x64": {
              "tar.gz": { file: "node-fixture.tar.gz", sha256: sum },
              "tar.xz": { file: "node-fixture.tar.gz", sha256: sum },
            },
            "linux-arm64": {
              "tar.gz": { file: "node-fixture.tar.gz", sha256: sum },
              "tar.xz": { file: "node-fixture.tar.gz", sha256: sum },
            },
          },
        },
      },
      usual,
    );
    try {
      const { world } = lab;
      const { host } = await lab.lab();
      lab.ssh.plan({ path: tools });
      await lab.connect(host.id);
      const up = await lab.standing(host.id, "connected");
      expect(up.failure).toBeNull();
      expect(up.remote?.nodeVersion).toMatch(/^v\d+\.\d+/);
      const log = (await lab.details(host.id)).log;
      expect(log).toContain(
        "no Node.js 22 or later on the machine: bringing nodejs.org's tar.gz build for linux-x64",
      );
      expect(log).toContain("is unpacked there");
      // Fetched once, from the release, checked by its checksum and kept; sent once, and unpacked
      // under the program's root by its checksum's name.
      expect(readFileSync(askedLog, "utf8")).toBe(
        `https://nodejs.invalid/dist/v24.22.3/node-fixture.tar.gz\n`,
      );
      expect(sha256Of(join(fixture, "kept", "node-fixture.tar.gz"))).toBe(sum);
      const runtimes = join(lab.home, ".setsuna-remote", "runtimes");
      expect(existsSync(join(runtimes, `${sum}.tar.gz`))).toBe(true);
      expect(existsSync(join(runtimes, `node-${sum}`, "bin", "node"))).toBe(
        true,
      );
      // The daemon was started with the Node brought, not with one of the machine's.
      const start = lab.ssh
        .over()
        .map((one) => one.at(-1)!)
        .find((one) => one.includes("'daemon'"))!;
      expect(start).toContain(`node-${sum}/bin/node`);
      // A second connection sends nothing again: the archive is there under its name.
      const before = lab.ssh.over().length;
      await lab.disconnect(host.id);
      await until(
        () =>
          !existsSync(join(lab.home, ".setsuna-remote", "run", "agent-1.pid")),
        "the daemon to stop",
      );
      await lab.connect(host.id);
      await lab.standing(host.id, "connected");
      expect(
        readFileSync(askedLog, "utf8").split("\n").filter(Boolean),
      ).toHaveLength(1);
      const log2 = (await lab.details(host.id)).log;
      expect(log2).toContain("is there already");
      expect(
        lab.ssh
          .over()
          .slice(before)
          .filter((one) => one.at(-1)!.includes('cat > "$f.part"')),
      ).toHaveLength(0);
      expect(
        world.host.ssh.requireProgram(host.machineId).remote.nodeVersion,
      ).toMatch(/^v\d+\.\d+/);
      await lab.disconnect(host.id);
    } finally {
      await lab.close();
      rmSync(fixture, { recursive: true, force: true });
    }
  });
});
