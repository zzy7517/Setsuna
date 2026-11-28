/*
 * Projects as "Add project" gives them (`projects.ts`, `git.ts`, after orca): a directory in a
 * work tree is its root; four passes find the project there already; a directory in no work tree
 * is a project too; a new project is a directory, a repository and a first commit, and nothing is
 * left behind when it cannot be made. And what a project says of its tasks, and of itself for
 * the agents. The repositories are real git, in temporary directories. The first brief that
 * carries a description is `task-runs.test.ts`.
 */
import type {
  BoardTaskView,
  ProjectResults,
  ProjectView,
  TaskResults,
} from "@eta/client-contracts";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { section, until, World, type WorldOptions } from "./world";
import { CLAUDE, refused, registryOf } from "./world";

const WHO = ["-c", "user.name=Tests", "-c", "user.email=tests@example.invalid"];
const git = (cwd: string, ...args: string[]): string =>
  execFileSync("git", ["-C", cwd, ...WHO, ...args], {
    encoding: "utf8",
  }).trim();

/** A repository with one commit on `main`. */
function repository(dir: string): void {
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "--quiet", "-b", "main");
  writeFileSync(join(dir, "README.md"), "# Repo\n");
  git(dir, "add", ".");
  git(dir, "commit", "--quiet", "-m", "First");
}

/** A host on a scratch directory, with a yard of directories beside it: the board alone. */
async function yard(
  options: Partial<Omit<WorldOptions, "runtimes" | "taskRuns">> = {},
) {
  const dir = mkdtempSync(join(tmpdir(), "setsuna-projects-"));
  const world = await World.start({
    runtimes: registryOf(CLAUDE),
    taskRuns: false,
    ...options,
  });
  const add = (path: string, name?: string) =>
    world.call<ProjectResults["add"]>(
      "projects",
      "add",
      name === undefined ? { path } : { path, name },
    );
  const create = (parent: string, name: string) =>
    world.call<ProjectResults["createFresh"]>("projects", "createFresh", {
      parent,
      name,
    });
  const update = (projectId: string, fields: Record<string, unknown>) =>
    world.call<ProjectResults["update"]>("projects", "update", {
      projectId,
      ...fields,
    });
  /** The project as the list shows it, once the list shows it as `does` says. */
  const listed = async (
    id: string,
    does: (one: ProjectView) => boolean = () => true,
  ): Promise<ProjectView> => {
    const shown = () => world.projects().find((one) => one.id === id);
    await until(
      () => shown() !== undefined && does(shown()!),
      `the list to show ${id}`,
    );
    return shown()!;
  };
  /** The projects a page lists: an agent's own directory is not one of them. */
  const page = () => world.projects().filter((one) => one.kind === "project");
  const close = async () => {
    await world.stop();
    rmSync(dir, { recursive: true, force: true });
  };
  return { dir, world, add, create, update, listed, page, close };
}

const make = (world: World, args: Record<string, unknown>) =>
  world.call<TaskResults["create"]>("tasks", "create", args);

describe("adding a project", () => {
  it("is the root of the work tree, whichever directory in it was chosen", async () => {
    const { dir, add, listed, page, close } = await yard();
    try {
      const code = join(dir, "code");
      repository(code);
      const inside = join(code, "packages", "ui");
      mkdirSync(inside, { recursive: true });

      // A directory inside the work tree: the project is the work tree's root, named for it.
      const first = await add(inside);
      expect(first.existed).toBe(false);
      expect(first.project).toMatchObject({
        path: code,
        name: "code",
        kind: "project",
        git: true,
        archived: false,
        description: "",
        tasks: { total: 0, done: 0 },
      });
      expect(first.project.display.endsWith("code")).toBe(true);
      expect(first.project.lastActivityAt).toBe(first.project.updatedAt);

      // The root itself, and the directory again: the project there already.
      const again = await add(code);
      expect(again).toMatchObject({
        existed: true,
        project: { id: first.project.id },
      });
      expect(await add(inside)).toMatchObject({
        existed: true,
        project: { id: first.project.id },
      });
      // A name sent for a project that is there already does not rename it.
      expect(await add(inside, "Not the name")).toMatchObject({
        project: { name: "code" },
      });
      expect((await listed(first.project.id)).path).toBe(code);
      expect(page()).toHaveLength(1);
    } finally {
      await close();
    }
  });

  it("finds the project there already by its real path, and by the checkout a worktree is of", async () => {
    const { dir, add, close } = await yard();
    try {
      // A link to a directory in no work tree: git says nothing of it, and the entry is the same.
      const plain = join(dir, "plain");
      mkdirSync(plain);
      const link = join(dir, "plain-link");
      symlinkSync(plain, link);
      const there = await add(plain);
      expect(there.project.git).toBe(false);
      expect(await add(link)).toMatchObject({
        existed: true,
        project: { id: there.project.id, path: plain },
      });

      // A link to a work tree: git names the real root, and that is the project.
      const code = join(dir, "code");
      repository(code);
      const alias = join(dir, "code-link");
      symlinkSync(code, alias);
      const repo = await add(code);
      expect(await add(alias)).toMatchObject({
        existed: true,
        project: { id: repo.project.id },
      });

      // A linked worktree of a checkout that is a project: the checkout is the project.
      const worktree = join(dir, "wt");
      git(code, "worktree", "add", "--quiet", "-b", "wt", worktree);
      expect(await add(worktree)).toMatchObject({
        existed: true,
        project: { id: repo.project.id, path: code },
      });

      // A linked worktree of a checkout nobody added is a project of its own, where it is.
      const other = join(dir, "other");
      repository(other);
      const second = join(dir, "other-wt");
      git(other, "worktree", "add", "--quiet", "-b", "wt", second);
      const own = await add(second);
      expect(own).toMatchObject({
        existed: false,
        project: { path: second, name: "other-wt", git: true },
      });
      // The checkout, added after it, is a project of its own too: a checkout finds its worktrees,
      // a worktree added first does not make its checkout its own.
      const checkout = await add(other);
      expect(checkout).toMatchObject({
        existed: false,
        project: { path: other, git: true },
      });
      expect(checkout.project.id).not.toBe(own.project.id);
    } finally {
      await close();
    }
  });

  it("takes a directory in no work tree as it is", async () => {
    const { dir, add, close } = await yard();
    try {
      const notes = join(dir, "notes");
      mkdirSync(join(notes, "2026"), { recursive: true });
      writeFileSync(join(notes, "a.md"), "a");
      const found = await add(notes);
      expect(found).toMatchObject({
        existed: false,
        project: { path: notes, name: "notes", git: false, kind: "project" },
      });
      // A directory inside it is a project of its own: there is no root to stand in for it.
      const year = await add(join(notes, "2026"));
      expect(year).toMatchObject({
        existed: false,
        project: { path: join(notes, "2026"), name: "2026", git: false },
      });
    } finally {
      await close();
    }
  });

  it("refuses a path that is not a directory, and another machine", async () => {
    const { dir, world, add, page, close } = await yard();
    try {
      await refused(add(join(dir, "nowhere")), "not_found");
      const file = join(dir, "a.txt");
      writeFileSync(file, "a");
      await refused(add(file), "not_directory");
      await refused(
        world.call("projects", "add", { path: dir, machineId: "another" }),
        "unknown_machine",
      );
      expect(page()).toEqual([]);
    } finally {
      await close();
    }
  });

  it("brings back a project that was put away, and putting one away deletes nothing", async () => {
    const { dir, add, update, listed, close } = await yard();
    try {
      const notes = join(dir, "notes");
      mkdirSync(notes);
      writeFileSync(join(notes, "keep.txt"), "kept");
      const { project } = await add(notes);
      expect(
        (await update(project.id, { archived: true })).project.archived,
      ).toBe(true);
      await listed(project.id, (one) => one.archived);

      const again = await add(notes);
      expect(again).toMatchObject({
        existed: true,
        project: { id: project.id, archived: false },
      });
      await listed(project.id, (one) => !one.archived);
      // The directory is as it was.
      expect(existsSync(notes)).toBe(true);
      expect(readFileSync(join(notes, "keep.txt"), "utf8")).toBe("kept");
    } finally {
      await close();
    }
  });
});

describe("a new project", () => {
  const saved = { ...process.env };
  afterEach(() => {
    for (const key of Object.keys(process.env))
      if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  });
  /**
   * A global git config of the test's own, so what git knows of an author is said here and not
   * by the machine's: `withAuthor` false is a git that has none.
   */
  function authorConfig(withAuthor: boolean): void {
    const file = join(
      mkdtempSync(join(tmpdir(), "setsuna-gitconfig-")),
      "config",
    );
    writeFileSync(
      file,
      withAuthor
        ? "[user]\n\tname = Tests\n\temail = tests@example.invalid\n"
        : "",
    );
    process.env.GIT_CONFIG_GLOBAL = file;
    process.env.GIT_CONFIG_NOSYSTEM = "1";
    for (const key of [
      "GIT_AUTHOR_NAME",
      "GIT_AUTHOR_EMAIL",
      "GIT_COMMITTER_NAME",
      "GIT_COMMITTER_EMAIL",
      "EMAIL",
    ])
      delete process.env[key];
  }

  it("is a directory, a repository with a first commit, and then a project", async () => {
    authorConfig(true);
    const { dir, create, add, listed, close } = await yard();
    try {
      const parent = join(dir, "projects");
      mkdirSync(parent);
      const made = await create(parent, "Ideas");
      expect(made.existed).toBe(false);
      const target = join(parent, "Ideas");
      expect(made.project).toMatchObject({
        path: target,
        name: "Ideas",
        git: true,
        kind: "project",
      });
      expect(existsSync(join(target, ".git"))).toBe(true);
      expect(git(target, "log", "-1", "--format=%s")).toBe("Initial commit");
      expect(git(target, "status", "--porcelain")).toBe("");
      expect((await listed(made.project.id)).path).toBe(target);

      // The same name again is the project there already; nothing is made twice.
      expect(await create(parent, "Ideas")).toMatchObject({
        existed: true,
        project: { id: made.project.id },
      });
      // A directory that is there and empty is taken as it is.
      mkdirSync(join(parent, "Empty"));
      expect(await create(parent, "Empty")).toMatchObject({
        existed: false,
        project: { path: join(parent, "Empty"), git: true },
      });
      expect(await add(target)).toMatchObject({
        existed: true,
        project: { id: made.project.id },
      });
    } finally {
      await close();
    }
  });

  it("is refused a name that is not one path segment, and a parent that is not there", async () => {
    authorConfig(true);
    const { dir, create, page, close } = await yard();
    try {
      const parent = join(dir, "projects");
      mkdirSync(parent);
      await refused(create(parent, ""), "name_required");
      await refused(create(parent, "   "), "name_required");
      for (const name of ["a/b", "a\\b", ".", ".."])
        await refused(create(parent, name), "name_invalid");
      await refused(create(join(dir, "nowhere"), "Ideas"), "not_found");
      expect(page()).toEqual([]);
      expect(existsSync(join(parent, "Ideas"))).toBe(false);
    } finally {
      await close();
    }
  });

  it("is refused a target that is there and not an empty directory, which it leaves as it is", async () => {
    authorConfig(true);
    const { dir, create, close } = await yard();
    try {
      const parent = join(dir, "projects");
      const full = join(parent, "Full");
      mkdirSync(full, { recursive: true });
      writeFileSync(join(full, "mine.txt"), "mine");
      await refused(create(parent, "Full"), "target_not_empty");
      expect(readFileSync(join(full, "mine.txt"), "utf8")).toBe("mine");
      expect(existsSync(join(full, ".git"))).toBe(false);

      const file = join(parent, "a.txt");
      writeFileSync(file, "a");
      await refused(create(parent, "a.txt"), "not_directory");
      expect(existsSync(file)).toBe(true);
    } finally {
      await close();
    }
  });

  it("leaves nothing behind when the repository cannot be made", async () => {
    const { dir, create, close } = await yard();
    try {
      const parent = join(dir, "projects");
      mkdirSync(parent, { recursive: true });

      // A git with no author: the directory it made goes; one it was given stays, without the
      // repository it started in it.
      authorConfig(false);
      await refused(create(parent, "NoAuthor"), "git_identity_missing");
      expect(existsSync(join(parent, "NoAuthor"))).toBe(false);
      const given = join(parent, "Given");
      mkdirSync(given);
      await refused(create(parent, "Given"), "git_identity_missing");
      expect(existsSync(given)).toBe(true);
      expect(existsSync(join(given, ".git"))).toBe(false);

      // A directory that already holds a repository is refused as not empty, and keeps it.
      const kept = join(parent, "Kept");
      mkdirSync(kept);
      git(kept, "init", "--quiet");
      await refused(create(parent, "Kept"), "target_not_empty");
      expect(existsSync(join(kept, ".git"))).toBe(true);
    } finally {
      await close();
    }
  });

  it("is not made where there is no git to make it a repository", async () => {
    authorConfig(true);
    const dir = mkdtempSync(join(tmpdir(), "setsuna-projects-"));
    const { create, page, close } = await yard({
      git: join(dir, "no-such-git"),
    });
    try {
      const parent = join(dir, "projects");
      mkdirSync(parent, { recursive: true });
      await refused(create(parent, "Ideas"), "no_git");
      expect(existsSync(join(parent, "Ideas"))).toBe(false);
      expect(page()).toEqual([]);
    } finally {
      await close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("what a project says of itself and of its tasks", () => {
  it("has a description, within a limit, and only a change moves it", async () => {
    const { dir, add, update, world, close } = await yard();
    try {
      const notes = join(dir, "notes");
      mkdirSync(notes);
      const { project } = await add(notes);
      const first = await update(project.id, {
        description: "Run the tests with `pnpm test`.",
      });
      expect(first.project.description).toBe("Run the tests with `pnpm test`.");
      expect(first.project.updatedAt).toBeGreaterThanOrEqual(project.updatedAt);
      expect(first.project.lastActivityAt).toBe(first.project.updatedAt);

      // The same description again, and a field as it was: nothing moves.
      const again = await update(project.id, {
        description: "Run the tests with `pnpm test`.",
        name: "notes",
        archived: false,
      });
      expect(again.project.updatedAt).toBe(first.project.updatedAt);
      expect(again.project.lastActivityAt).toBe(first.project.lastActivityAt);

      // Cleared with an empty string; too long is refused; a blank name too.
      expect(
        (await update(project.id, { description: "" })).project.description,
      ).toBe("");
      await refused(
        update(project.id, { description: "x".repeat(10_001) }),
        "description_too_long",
      );
      await refused(update(project.id, { name: " " }), "name_required");
      expect(
        world.projects().find((one) => one.id === project.id)?.description,
      ).toBe("");
    } finally {
      await close();
    }
  });

  it("has the tasks made from its page, and counts the ones on the board", async () => {
    const { dir, world, add, close } = await yard();
    try {
      const agent = await world.agent("Ada");
      const notes = join(dir, "notes");
      mkdirSync(notes);
      const { project } = await add(notes);

      // From the project's page: no conversation above it, and the project's directory to work in.
      const { tasks } = await make(world, {
        projectId: project.id,
        status: "backlog",
        tasks: [{ title: "Write", assignee: agent.id }],
      });
      const write = tasks[0]!;
      expect(write).toMatchObject({
        projectId: project.id,
        conversationId: null,
        originConversationId: null,
        workspace: { mode: "local", path: null, branch: null },
      });
      // The board's row says the project too.
      const row = () =>
        section<BoardTaskView[]>(world.client, "tasks", "list")?.find(
          (one) => one.id === write.id,
        );
      await until(
        () => row()?.projectId === project.id,
        "the board to say the project",
      );
      // The count is of what is on the board: not archived, not cancelled.
      const seen = () => world.projects().find((one) => one.id === project.id);
      const counted = async (total: number, done: number) => {
        await until(
          () => seen()?.tasks?.total === total && seen()?.tasks?.done === done,
          `the project to count ${done} of ${total} (it counts ${JSON.stringify(seen()?.tasks)})`,
        );
        return seen()!;
      };
      await counted(1, 0);
      // A project that is not there is refused; under a conversation, the one named is not read.
      await refused(
        make(world, {
          projectId: "no-such-project",
          tasks: [{ title: "Nowhere", assignee: agent.id }],
        }),
        "unknown_project",
      );
      const chat = await world.conversation(project.id, [agent.id]);
      const inChat = (
        await make(world, {
          projectId: project.id,
          conversationId: chat.id,
          tasks: [{ title: "In the chat", assignee: agent.id }],
        })
      ).tasks[0]!;

      await counted(2, 0);
      const set = (taskId: string, status: string) =>
        world.call("tasks", "update", { taskId, status });
      await set(write.id, "done");
      await counted(2, 1);
      await set(inChat.id, "cancelled");
      const shown = await counted(1, 1);
      // The last change is a task's.
      const board =
        section<BoardTaskView[]>(world.client, "tasks", "list") ?? [];
      const last = Math.max(...board.map((one) => one.updatedAt));
      expect(shown.lastActivityAt).toBe(Math.max(shown.updatedAt, last));

      const more = (
        await make(world, {
          projectId: project.id,
          status: "backlog",
          tasks: [{ title: "More", assignee: agent.id }],
        })
      ).tasks[0]!;
      await counted(2, 1);
      await world.call("tasks", "archive", { taskId: more.id });
      await counted(1, 1);
    } finally {
      await close();
    }
  });
});

describe("the projects there already are", () => {
  it("are asked of git once, when the host starts, and not each time they are listed", async () => {
    const dir = mkdtempSync(join(tmpdir(), "setsuna-probe-"));
    const code = join(dir, "code");
    repository(code);
    const notes = join(dir, "notes");
    mkdirSync(notes);

    // A host of before this version: its rows never heard of git.
    const before = await World.start({
      runtimes: registryOf(CLAUDE),
      taskRuns: false,
    });
    const repo = await before.project(code);
    const plain = await before.project(notes);
    before.host.store.run("UPDATE project SET git = NULL");
    const dataDir = before.dataDir;
    await before.halt();

    // A git that writes down what it is asked, and where.
    const calls = join(dir, "calls");
    const real = execFileSync("sh", ["-c", "command -v git"], {
      encoding: "utf8",
    }).trim();
    const noted = join(dir, "noted-git");
    writeFileSync(
      noted,
      `#!/bin/sh\nprintf '%s %s\\n' "$PWD" "$*" >> "${calls}"\nexec "${real}" "$@"\n`,
    );
    execFileSync("chmod", ["+x", noted]);
    const asked = (path: string): number =>
      existsSync(calls)
        ? readFileSync(calls, "utf8")
            .split("\n")
            .filter((line) => line.startsWith(`${path} rev-parse`)).length
        : 0;

    const after = await World.start({
      runtimes: registryOf(CLAUDE),
      taskRuns: false,
      dataDir,
      git: noted,
    });
    try {
      await until(
        () =>
          after.projects().find((one) => one.id === repo.project.id)?.git ===
          true,
        "the repository to be known as one",
      );
      const plainNow = after
        .projects()
        .find((one) => one.id === plain.project.id);
      expect(plainNow?.git).toBe(false);
      // Each was asked, and is not asked again, however many times the list is read.
      const repositoryAsked = asked(code);
      const plainAsked = asked(notes);
      expect(repositoryAsked).toBeGreaterThan(0);
      expect(plainAsked).toBeGreaterThan(0);
      for (let i = 0; i < 5; i += 1) await after.call("tasks", "list", {});
      await after.call("agents", "runtimes", {});
      expect(asked(code)).toBe(repositoryAsked);
      expect(asked(notes)).toBe(plainAsked);
    } finally {
      await after.halt();
    }

    // The next start knows already, and asks nothing.
    const before_ = asked(code);
    const later = await World.start({
      runtimes: registryOf(CLAUDE),
      taskRuns: false,
      dataDir,
      git: noted,
    });
    try {
      expect(
        later.projects().find((one) => one.id === repo.project.id)?.git,
      ).toBe(true);
      await later.call("tasks", "list", {});
      expect(asked(code)).toBe(before_);
    } finally {
      await later.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
