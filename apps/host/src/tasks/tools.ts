/*
 * The executor's tools, served to its runtime over MCP (`serveMcpTools`, oar): how an agent that
 * works on a task says how it is going and that it is done.
 *
 * Ported from eta (`apps/eta/src/tasks/tools.ts`, the executor's `runTools` and the reading they
 * share, under the MIT license; see VENDORED.md) and from the serving of them
 * (`packages/eta-runtime-kit/src/host-tools.ts`). The words a model reads are eta's: the
 * descriptions carry the discipline, and the rules are the board's (`board.ts`), not these's.
 *
 * Changed from eta:
 * - A tool is an oar host tool (a name, a description, a JSON schema and what a call does), not a
 *   kernel tool of the eta harness; the model sees each under the server's name
 *   (`mcp__setsuna__finish_task`).
 * - A server of its own for each task session, since a call says neither which session nor which
 *   run made it: the tools made for a session speak for that session's agent on that session's
 *   task, and which tools those are is by who the agent is to the task, as in eta (`taskTools`):
 *   the executor's (`runTools`) or a mentioned agent's (`mentionedTools`). (eta serves one per
 *   delegate, for the same reason.) Which run of the task the session is working on is asked at
 *   each call, as in eta: a session outlives its runs, since a comment that arrives later wakes
 *   another one in the same session.
 * - The branch is `setsuna/task-<N>`, where eta's is `eta/task-<N>`.
 * - The tools that write do so only for a run that is going of its own will. One that was stopped
 *   (its task made done, cancelled or archived; its agent deleted) is in its last turn for a
 *   moment yet, and what the model says in it is not written; eta takes it.
 * - No `create_subtask` (a task is split from the page, not by its executor), no `list_tasks`,
 *   which nothing tells of, and no tools for a session that is an agent in a conversation (eta's
 *   `conversationTools`): a task is made from the page here.
 * - Nothing is said of published artifacts, in a description or on a timeline: this host has none.
 */
import type {
  BoardTaskView,
  TaskActivityView,
  TaskActor,
  TaskDependencyView,
  TaskRefView,
} from "@eta/client-contracts";
import {
  archivedEntry,
  dependencyEntry,
  parentEntry,
  subtaskEntry,
  unarchivedEntry,
} from "@eta/client-contracts";
import { serveMcpTools } from "@botiverse/oar";
import type { HostTool, HostToolResult, ServedMcpTools } from "@botiverse/oar";
import type { TaskBoard } from "./board";
import { ARCHIVED_RULE, archivedNote, archivedSaid } from "./archived";
import type { TaskRunner } from "./runner";
import { branchOf } from "./graph";
import { executorOf, type TaskRecord } from "./store";

/** The MCP server the task tools are served under: what a runtime builds its spellings from. */
export const TOOLS_SERVER = "setsuna";

/** What the tools need: the board's rules, the runner's, and a name for an agent. */
export interface TaskToolDeps {
  board: Pick<TaskBoard, "find" | "detail" | "activity" | "update" | "comment">;
  runner: Pick<
    TaskRunner,
    "workingRunOf" | "requireGoing" | "submit" | "answer"
  >;
  agentOf: (agentId: string) => { name: string } | undefined;
}

/** A failure the model can act on, from anything the board refused. */
const failure = (error: unknown): HostToolResult => ({
  content: [
    {
      type: "text",
      text: error instanceof Error ? error.message : String(error),
    },
  ],
  isError: true,
});

/** One of the fields a model sends, as a string when it sent one. */
function stringOf(
  input: Readonly<Record<string, unknown>>,
  key: string,
): string | undefined {
  const value = input[key];
  return typeof value === "string" ? value : undefined;
}

/** One edge in words: `#12 [in_review] Title (resolved, done required)`. */
const edgeLine = (edge: TaskDependencyView): string =>
  `#${edge.number} [${edge.status}] ${edge.title} (${edge.state}${edge.requireDone ? ", done required" : ""})`;

const refLine = (task: TaskRefView): string =>
  `#${task.number} [${task.status}] ${task.title}`;

/** The tools that read the board, and the words they share. */
function reading(deps: TaskToolDeps) {
  const { board } = deps;
  /** Who, in words: an agent by its name, the user and the system as themselves. */
  const whoIs = (by: TaskActor): string =>
    by.kind === "agent"
      ? (deps.agentOf(by.agentId ?? "")?.name ?? "a deleted agent")
      : by.kind === "user"
        ? "the user"
        : "the system";

  const taskOf = (idOrNumber: string): TaskRecord => {
    const task = board.find(idOrNumber.trim());
    if (task === undefined) throw new Error(`no such task: ${idOrNumber}`);
    return task;
  };

  const nameOf = (agentId: string): string =>
    deps.agentOf(agentId)?.name ?? "a deleted agent";

  /** Who archived the task and when, in words; undefined when it is not archived. */
  const archived = (task: BoardTaskView): string | undefined =>
    archivedSaid(task, board.activity(task.id), nameOf);

  /** One line: what a model can read without asking for the task. */
  const line = (task: BoardTaskView): string => {
    const waits = task.waitingOn ?? [];
    const parent =
      task.parentId == null ? undefined : board.find(task.parentId);
    const away = archived(task);
    return (
      `#${task.number} [${task.status}]${away === undefined ? "" : " [archived]"} ${task.title} — ` +
      `${task.runStatus === null ? "never run" : `run ${task.runStatus}`}, ` +
      `created by ${whoIs(task.createdBy)}${
        task.assigneeAgentId === null
          ? ""
          : `, assigned to ${nameOf(task.assigneeAgentId)}`
      }${parent === undefined ? "" : `; subtask of #${parent.number}`}${
        task.subtasks == null
          ? ""
          : `; subtasks ${task.subtasks.done}/${task.subtasks.total} done`
      }${
        waits.length === 0
          ? ""
          : `; waits for ${waits.map((edge) => `#${edge.number}${edge.state === "cancelled" ? " (cancelled)" : ""}${edge.via === null ? "" : ` (via #${edge.via})`}`).join(", ")}`
      }${away === undefined ? "" : `; archived: ${away}`}`
    );
  };

  /** A `dependency` entry in words: the host writes only its data, and a model reads English. */
  const dependencySaid = (data: TaskActivityView["data"]): string | null => {
    const read = dependencyEntry(data);
    if (read === undefined) return null;
    const other = `#${read.number} "${read.title}"`;
    switch (read.action) {
      case "added":
        return `Waits for ${other}${read.requireDone ? " (only done resolves it)" : ""}.`;
      case "required":
        return read.requireDone
          ? `Waits for ${other} to be done, not only in review.`
          : `Waits for ${other} to be in review or done.`;
      case "removed":
        return `No longer waits for ${other}.`;
      case "deleted":
        return `${other} was deleted, so this task no longer waits for it.`;
      case "blocked":
        return `${other} was cancelled, and this task waits for it, so it will not start on its own. Remove the dependency to let it start, or cancel this task.`;
      case "unblocked":
        return "No dependency of this task is cancelled any more, so it goes back to todo and its work starts once what it waits for is resolved.";
    }
  };

  /** A `parent` or `subtask` entry in words, from its data, like `dependencySaid`. */
  const treeSaid = (activity: TaskActivityView): string | null => {
    const named = (ref: { number: number; title: string }) =>
      `#${ref.number} "${ref.title}"`;
    if (activity.kind === "parent") {
      const read = parentEntry(activity.data);
      if (read === undefined) return null;
      if (read.to !== null) return `A subtask of ${named(read.to)}.`;
      return read.deleted
        ? `${named(read.from!)} was deleted, so this task is no longer a subtask of it.`
        : `No longer a subtask of ${named(read.from!)}.`;
    }
    if (activity.kind !== "subtask") return null;
    const read = subtaskEntry(activity.data);
    if (read === undefined) return null;
    switch (read.action) {
      case "added":
        return `${named(read.task)} is a subtask of this task.`;
      case "removed":
        return `${named(read.task)} is no longer a subtask of this task.`;
      case "deleted":
        return `Subtask ${named(read.task)} was deleted.`;
      case "all_cancelled":
        return "Every subtask of this task is cancelled, so there is nothing left to work on. Add a subtask, or decide what becomes of this task.";
    }
  };

  /** An `archived` or `unarchived` entry in words, from its data, like `dependencySaid`. */
  const archiveSaid = (activity: TaskActivityView): string | null => {
    if (activity.kind === "archived") {
      const read = archivedEntry(activity.data);
      const why =
        read.reason === "stale"
          ? `done or cancelled and quiet for ${read.days ?? "?"} days`
          : "put away by hand";
      return `Archived (${why})${read.with === null ? "" : ` with #${read.with.number}`}: off the board's lists until something new happens on it.`;
    }
    if (activity.kind !== "unarchived") return null;
    const read = unarchivedEntry(activity.data);
    return read.cause === "manual"
      ? `Back on the board${read.with === null ? "" : ` with #${read.with.number}`}.`
      : `Back on the board: something new happened on it (${read.cause}).`;
  };

  const entry = (activity: TaskActivityView): string => {
    const { data } = activity;
    const said =
      (activity.kind === "dependency"
        ? dependencySaid(data)
        : (treeSaid(activity) ?? archiveSaid(activity))) ??
      activity.body ??
      (activity.kind === "status" || activity.kind === "title"
        ? `${String(data.from)} -> ${String(data.to)}`
        : "");
    return (
      `${new Date(activity.createdAt).toISOString()} [${activity.kind}] ` +
      `${whoIs(activity.actor)}${said === "" ? "" : `: ${said}`}`
    );
  };

  return { whoIs, taskOf, nameOf, archived, line, entry };
}

/** A tool's input: an object of the given properties, the required ones required, and closed to other keys when `closed`. */
const schema = (
  properties: Record<string, unknown>,
  required: readonly string[] = [],
  closed = false,
) => ({
  type: "object",
  properties,
  ...(required.length === 0 ? {} : { required }),
  ...(closed ? { additionalProperties: false } : {}),
});

/** The tool that reads one task in full: the executor's and a mentioned agent's alike. */
function readingTool(deps: TaskToolDeps): HostTool {
  const { board } = deps;
  const { taskOf, nameOf, archived, line, entry } = reading(deps);
  const get: HostTool = {
    name: "get_task",
    description:
      "One task in full: its description, where it is worked on, its runs and its timeline " +
      "(comments, status changes), and whether it is archived, by whom and when.",
    inputSchema: schema({
      task: {
        type: "string",
        description: "The task's number (12 or #12) or id",
      },
    }),
    handler(input) {
      try {
        const record = taskOf(stringOf(input, "task") ?? "");
        const detail = board.detail(record.id)!;
        const timeline = board.activity(detail.id).map(entry).join("\n");
        // Where it works, a project at a time: a task that works in several has a line each.
        const isAt = (one: typeof detail.workspace): string =>
          one.mode === "worktree"
            ? `a git worktree${one.path === null ? "" : ` at ${one.path}`} on branch ${one.branch ?? branchOf(detail.number)}`
            : "the project directory";
        const places = detail.workspaces ?? [detail.workspace];
        const where =
          places.length <= 1
            ? isAt(places[0] ?? detail.workspace)
            : `a worktree or a directory of its own in each of ${places.length} projects:\n${places.map((one) => `- ${isAt(one)}`).join("\n")}`;
        const runs = detail.runs
          .map(
            (run) =>
              `${new Date(run.createdAt).toISOString()} ${run.status}${run.error === null ? "" : ` (${run.error})`}`,
          )
          .join("\n");
        const graph = [
          (detail.ancestors ?? []).length === 0
            ? undefined
            : `Part of: ${detail.ancestors!.map(refLine).join(" › ")}`,
          (detail.children ?? []).length === 0
            ? undefined
            : `Subtasks (its status comes from them):\n${detail.children!.map(refLine).join("\n")}`,
          (detail.dependsOn ?? []).length === 0
            ? undefined
            : `Waits for:\n${detail.dependsOn!.map(edgeLine).join("\n")}`,
          (detail.dependents ?? []).length === 0
            ? undefined
            : `Waited for by:\n${detail.dependents!.map(edgeLine).join("\n")}`,
        ].filter((part) => part !== undefined);
        const away = archived(detail);
        const archivedPart =
          away === undefined
            ? ""
            : `\nArchived: ${away}. Changing or commenting on it brings it back onto the board.`;
        return `${line(detail)}${archivedPart}\nWorks in ${where}.\n\n${detail.description}\n\n${graph.length === 0 ? "" : `${graph.join("\n\n")}\n\n`}Runs:\n${runs === "" ? "(none)" : runs}\n\nTimeline:\n${timeline}`;
      } catch (error) {
        return failure(error);
      }
    },
  };
  return get;
}

/** The executor's tools: read the board, say how it is going, and finish. */
function runTools(
  deps: TaskToolDeps,
  who: { agentId: string; taskId: string },
): HostTool[] {
  const { board, runner } = deps;
  const actor: TaskActor = { kind: "agent", agentId: who.agentId };
  const { taskOf, nameOf } = reading(deps);
  const archivedNotice = archivedNote(board, nameOf);

  const task = () => taskOf(who.taskId);

  /**
   * The run this session is working on, asked each time: the session is the task's and outlives a
   * run, so the tools made when it was opened are still there when a later run of the same task is
   * called upon them.
   */
  const workingRun = () => {
    const run = runner.workingRunOf(who.taskId);
    if (run === undefined)
      throw new Error(
        "no run of this task is going, so there is nothing to report to",
      );
    return run;
  };

  const update: HostTool = {
    name: "update_task",
    description:
      `Change this task's title, description or status while you work (for example to blocked ` +
      `when you wait on something). Only the fields you give change. This cannot change the ` +
      `task's assignee. Moving it to review is finish_task's job, and done or cancelled is the ` +
      `user's call. ${ARCHIVED_RULE}`,
    inputSchema: schema(
      {
        title: { type: "string" },
        description: { type: "string" },
        status: {
          type: "string",
          description: "backlog, todo, in_progress or blocked",
        },
      },
      [],
      true,
    ),
    handler(input) {
      try {
        const status = stringOf(input, "status");
        if (
          status === "done" ||
          status === "cancelled" ||
          status === "in_review"
        )
          throw new Error(
            status === "in_review"
              ? "use finish_task to move the task to review"
              : `moving the task to ${status} is for the user to decide`,
          );
        runner.requireGoing(workingRun(), "the task was not changed");
        const archived = archivedNotice.before(who.taskId);
        const fields: Record<string, string> = {};
        for (const key of ["title", "description", "status"]) {
          const value = stringOf(input, key);
          if (value !== undefined) fields[key] = value;
        }
        const updated = board.update(task().id, fields, actor);
        return `#${updated.number} is now [${updated.status}] "${updated.title}".${archived?.after() ?? ""}`;
      } catch (error) {
        return failure(error);
      }
    },
  };

  const comment: HostTool = {
    name: "comment_task",
    description:
      `Post a comment on this task: a progress note or a question for the user. It is on the ` +
      `task's timeline. It does not end your run; finish_task does. ${ARCHIVED_RULE}`,
    inputSchema: schema({
      body: { type: "string", description: "What to say" },
    }),
    handler(input) {
      try {
        runner.requireGoing(workingRun(), "the comment was not posted");
        const archived = archivedNotice.before(who.taskId);
        // Your own comment is not sent back to you, and does not wake the task either.
        board.comment(task().id, stringOf(input, "body") ?? "", actor, {
          deliver: false,
        });
        return `Commented on #${taskOf(who.taskId).number}.${archived?.after() ?? ""}`;
      } catch (error) {
        return failure(error);
      }
    },
  };

  const finish: HostTool = {
    name: "finish_task",
    description:
      "Say that you are done with this task, or that you cannot go on without the user. The " +
      "summary becomes a comment on the task and is posted in the conversation the task came " +
      "from, in your name, and the task moves to review for the user to accept. Say what you " +
      "did, the result (the branch, files, anything to look at) and what the user should check. " +
      "Call it when you are done: a run that stops without it is reminded once, then fails.",
    inputSchema: schema(
      {
        summary: {
          type: "string",
          description: "What you did, the result, and what to check",
        },
        status: {
          type: "string",
          enum: ["in_review", "blocked"],
          description:
            "in_review (the default) when the work is done; blocked when you cannot go on without the user",
        },
      },
      ["summary"],
    ),
    handler(input) {
      try {
        const summary = stringOf(input, "summary");
        if (summary === undefined)
          throw new Error("finish_task needs a summary");
        const status = stringOf(input, "status") ?? "in_review";
        if (status !== "in_review" && status !== "blocked")
          throw new Error(
            `finish_task status is in_review or blocked, not ${JSON.stringify(input.status)}`,
          );
        return runner.submit(workingRun().id, { summary, status });
      } catch (error) {
        return failure(error);
      }
    },
  };

  return [readingTool(deps), update, comment, finish];
}

/** A mentioned agent's tools: read the board, and answer in the task's thread. */
function mentionedTools(
  deps: TaskToolDeps,
  who: { agentId: string; taskId: string },
): HostTool[] {
  const { runner } = deps;
  const { nameOf } = reading(deps);
  const archivedNotice = archivedNote(deps.board, nameOf);
  const answer: HostTool = {
    name: "comment_task",
    description:
      `Answer in this task's thread, in your name: what you were asked for, said once and in ` +
      `full. The user and the executor read it there. After it, stop: you are woken again when ` +
      `you are mentioned again. ${ARCHIVED_RULE}`,
    inputSchema: schema({
      body: { type: "string", description: "Your answer" },
    }),
    handler(input) {
      try {
        const archived = archivedNotice.before(who.taskId);
        return (
          runner.answer(
            who.taskId,
            who.agentId,
            stringOf(input, "body") ?? "",
          ) + (archived?.after() ?? "")
        );
      } catch (error) {
        return failure(error);
      }
    },
  };
  return [readingTool(deps), answer];
}

/**
 * The host tools of one task session: `agentId` is the agent the session is, `taskId` the task it
 * works on.
 */
export function taskTools(
  deps: TaskToolDeps,
  who: { agentId: string; taskId: string },
): HostTool[] {
  // A session of the task that is not its executor's is an agent mentioned on it: the executor is
  // the assignee when one was named, which is not always the maker.
  const task = deps.board.find(who.taskId);
  return task !== undefined && executorOf(task) !== who.agentId
    ? mentionedTools(deps, who)
    : runTools(deps, who);
}

/** The tools of one task session, served over MCP: the server a runtime session is opened with. */
export function serveTaskTools(
  deps: TaskToolDeps,
  who: { agentId: string; taskId: string },
): Promise<ServedMcpTools> {
  return serveMcpTools({ name: TOOLS_SERVER, tools: taskTools(deps, who) });
}
