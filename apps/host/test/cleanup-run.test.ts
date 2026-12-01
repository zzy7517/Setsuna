/*
 * The rules at work against machines (`WorkspaceCleanup`, the half of `tasks/cleanup.ts` that reads
 * each worktree and takes away what a rule takes): what it does when a machine answers, when one
 * does not, and what it holds of a task meanwhile.
 *
 * The machines here are fakes, each asked as a real one is (`WorkspaceMachine`), so what is read is
 * whatever a case says the machine said, and what was asked of it is kept. The verdict itself is
 * `cleanup.test.ts`'s; the whole host with real git is `workspaces.test.ts`'s.
 */
import type {
  WorkspaceCleanupRun,
  WorkspaceCleanupRunRow,
} from "@eta/client-contracts";
import type { WorktreeFacts } from "@setsuna/reposcan";
import { describe, expect, it } from "vitest";
import { WorkspaceCleanup, type WorkspaceMachine } from "../src/tasks/cleanup";
import type { TaskRecord } from "../src/tasks/store";

const DAY = 24 * 60 * 60 * 1000;
const NOW = 1_800_000_000_000;
const PATH = "/worktrees/p1/task-1";
const KEY = "task:t1:p1";

const clean: WorktreeFacts = {
  state: "present",
  branch: "setsuna/task-1",
  head: "abc",
  changed: { staged: 0, unstaged: 0, untracked: 0 },
  ahead: 0,
  atRisk: { count: 0, samplePaths: [], complete: true },
  said: null,
};

/** A task done long ago, with a worktree in the first project, and any others a case gives. */
const doneTask = (over: Partial<TaskRecord> = {}): TaskRecord =>
  ({
    id: "t1",
    number: 1,
    title: "Done",
    status: "done",
    archivedAt: null,
    updatedAt: NOW - 10 * DAY,
    baseBranch: null,
    projectId: "p1",
    workspaces: [{ projectId: "p1", path: PATH, branch: "setsuna/task-1" }],
    ...over,
  }) as unknown as TaskRecord;

/** What a machine was asked to take away, with what. */
type TakeInput = Parameters<WorkspaceMachine["take"]>[0];

interface Machine extends WorkspaceMachine {
  /** Every `take`, in order, with what was asked. */
  taken: TakeInput[];
}

/** A machine linked to this host, saying what `speak` says of a worktree it is asked of. */
function machine(id: string, speak: () => Promise<WorktreeFacts>): Machine {
  const out: Machine = {
    id,
    name: id,
    online: true,
    taken: [],
    inspect: async () => await speak(),
    leftovers: async () => [],
    async take(input) {
      out.taken.push(input);
      return { result: "removed", branch: "none" };
    },
    async removeDead() {},
  };
  return out;
}

const silent = (): Promise<WorktreeFacts> =>
  Promise.reject(new Error("the machine did not answer"));

interface Yard {
  cleanup: WorkspaceCleanup;
  /** What was asked of the host around the rules, in order. */
  asked: string[];
  run(): Promise<WorkspaceCleanupRun>;
  remove(
    options?: Record<string, boolean>,
  ): Promise<{ rows: WorkspaceCleanupRunRow[] }>;
}

function yard(over: {
  machines: Machine[];
  tasks?: TaskRecord[];
  settings?: Record<string, unknown>;
  running?: boolean;
}): Yard {
  const asked: string[] = [];
  let saved: unknown = over.settings ?? null;
  const cleanup = new WorkspaceCleanup({
    machines: () => over.machines,
    tasks: () => over.tasks ?? [doneTask()],
    projects: () =>
      ["p1", "p2"].map((id) => ({
        id,
        machineId: over.machines[0]!.id,
        path: `/repo/${id}`,
        name: id,
      })) as never,
    running: () => over.running === true,
    hasChildren: () => false,
    letGo: (taskId) => void asked.push(`letGo ${taskId}`),
    clearWorktree: (taskId, projectId) =>
      void asked.push(`clearWorktree ${taskId} ${projectId}`),
    settings: {
      get: () => saved,
      set: (_key: string, value: unknown) => {
        saved = value;
      },
    },
    // No run is kept here but the one a case reads back: a store that remembers the last is enough.
    store: {
      all: () => [],
      run: () => ({ changes: 0 }),
    } as unknown as ConstructorParameters<typeof WorkspaceCleanup>[0]["store"],
    localRoot: "/worktrees",
    now: () => NOW,
  });
  return {
    cleanup,
    asked,
    run: () => cleanup.run("run-now"),
    remove: (options = {}) => cleanup.remove([KEY], options),
  };
}

describe("the rules at work against a machine", () => {
  it("takes a finished task's clean worktree away, read twice before it goes", async () => {
    let reads = 0;
    const here = machine("here", async () => {
      reads += 1;
      return clean;
    });
    const { run, asked } = yard({ machines: [here] });
    const did = await run();
    expect(did.counts).toEqual({ removed: 1, kept: 0, failed: 0 });
    expect(did.rows).toEqual([
      { key: KEY, outcome: "removed", rule: "finished", branch: "none" },
    ]);
    // Read, judged, read again, judged again: then taken.
    expect(reads).toBe(2);
    expect(asked).toEqual(["clearWorktree t1 p1", "letGo t1"]);
  });

  it("keeps a worktree whose machine would not answer, and takes nothing on an older reading", async () => {
    // An hour ago the machine said the worktree was clean, and the page still holds that (a
    // machine silent for a moment is not "unreadable" there). What is in a worktree changes, and
    // an ignored file's copy is looked for by the read alone, so nothing is taken on the old
    // reading: not by a rule, and not by hand either.
    let speaking: () => Promise<WorktreeFacts> = async () => clean;
    const far = machine("far", () => speaking());
    const { run, remove, cleanup } = yard({ machines: [far] });
    await cleanup.scan();
    expect(cleanup.list()[0]?.facts?.state).toBe("present");
    speaking = silent;
    expect(await run()).toMatchObject({
      counts: { removed: 0, kept: 1, failed: 0 },
      rows: [{ key: KEY, outcome: "kept", cause: "unreadable" }],
    });
    expect(await remove()).toEqual({
      rows: [{ key: KEY, outcome: "kept", cause: "unreadable" }],
    });
    expect(await remove({ discardChanges: true })).toEqual({
      rows: [{ key: KEY, outcome: "kept", cause: "unreadable" }],
    });
    expect(far.taken).toEqual([]);
    // The page is not told the worktree became unreadable: it still has the last thing said.
    expect(cleanup.list()[0]?.facts?.state).toBe("present");
  });

  it("keeps a worktree read clean when the machine falls silent before the second read", async () => {
    let reads = 0;
    const flaky = machine("far", async () => {
      reads += 1;
      return reads === 1 ? clean : await silent();
    });
    const { run } = yard({ machines: [flaky] });
    expect(await run()).toMatchObject({
      counts: { removed: 0, kept: 1, failed: 0 },
      rows: [{ key: KEY, outcome: "kept", cause: "unreadable" }],
    });
    expect(flaky.taken).toEqual([]);
  });
});
