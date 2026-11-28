/*
 * Tasks run (`tasks/runner.ts` with `runs.ts`, `workspace.ts` and `tools.ts`): a task made
 * workable is queued, started in a worktree of its project, at work in a session of its own that
 * is opened with the host's tools, and ended by what its executor reports. The model is a script
 * (oar's `scriptedRuntime`) that calls those tools the way a real one does — over the MCP server
 * its session was opened with — and the repository, its worktrees and its branches are real.
 */
import type { Runtime } from "@botiverse/oar";
import type { ScriptedTurn } from "@botiverse/oar/testing";
import { scriptedRuntime } from "@botiverse/oar/testing";
import type {
  AgentView,
  BoardTaskDetail,
  BoardTaskView,
  ConversationSummary,
  ProjectResults,
  ProjectView,
  TaskActivityView,
  TaskDetailSections,
  TaskResults,
  TaskRunView,
} from "@eta/client-contracts";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { section, until } from "./client";
import {
  type Turn,
  World,
  registryOf,
  runtimeOf,
  type WorldOptions,
} from "./world";

/* ---------------------------------------------------------------- a model that works a task */

/** The host's tools as the model reaches them: over the MCP server its session was opened with. */
interface Tools {
  /** Call one, and give what it said, and whether that was a refusal. */
  call(
    name: string,
    args: Record<string, unknown>,
  ): Promise<{ text: string; refused: boolean }>;
  /** What the server lists. */
  names(): Promise<string[]>;
}

/** What a scripted model does in one turn. `tools` is absent for a session that is a conversation's. */
type Act = (
  turn: ScriptedTurn,
  tools: Tools | undefined,
) => void | Promise<void>;

/** What a scripted model was told in one turn. */
interface Told {
  input: string;
  cwd: string | undefined;
  /** The comments steered into the turn while it worked. */
  steered: readonly string[];
  /** Whether the session was opened with the host's tools. */
  served: boolean;
}

async function toolsOf(turn: ScriptedTurn): Promise<Tools | undefined> {
  const server = turn.options.mcpServers?.[0];
  if (server === undefined) return undefined;
  if (!("url" in server))
    throw new Error("the host's tools were not served over http");
  let id = 0;
  const ask = async <T>(
    method: string,
    params: Record<string, unknown>,
  ): Promise<T> => {
    const response = await fetch(server.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(server.headers ?? {}),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
    });
    if (response.status !== 200)
      throw new Error(`the tools' server answered ${response.status}`);
    const reply = (await response.json()) as {
      result: T;
      error?: { message: string } | undefined;
    };
    if (reply.error !== undefined) throw new Error(reply.error.message);
    return reply.result;
  };
  return {
    async call(name, args) {
      const result = await ask<{
        content: { type: string; text?: string | undefined }[];
        isError?: boolean | undefined;
      }>("tools/call", { name, arguments: args });
      return {
        text: result.content
          .map((part) => (part.type === "text" ? (part.text ?? "") : ""))
          .join("\n"),
        refused: result.isError === true,
      };
    },
    async names() {
      const listed = await ask<{ tools: { name: string }[] }>("tools/list", {});
      return listed.tools.map((tool) => tool.name).sort();
    },
  };
}

/** A scripted model for task sessions: every turn it is given is recorded, then does what `acts` says for that turn (the last one holds for the rest). */
function model(...acts: Act[]): { turn: Turn; told: Told[] } {
  const told: Told[] = [];
  const turn: Turn = async (turn) => {
    const tools = await toolsOf(turn);
    const entry: Told = {
      input: turn.input,
      cwd: turn.options.cwd,
      steered: [...turn.steered],
      served: tools !== undefined,
    };
    told.push(entry);
    try {
      await acts[Math.min(told.length - 1, acts.length - 1)]!(turn, tools);
    } finally {
      entry.steered = [...turn.steered];
    }
  };
  return { turn, told };
}

/** The tools of a task's session; a turn that has none was opened wrong. */
function served(tools: Tools | undefined): Tools {
  if (tools === undefined)
    throw new Error("the session was opened without the host's tools");
  return tools;
}

/** Says something and stops, without reporting: the run is reminded, and fails if it does so again. */
const says =
  (text: string): Act =>
  async (turn) => {
    turn.say(text);
  };

/** Reports with `finish_task`. */
const finishes =
  (summary: string, status?: "in_review" | "blocked"): Act =>
  async (turn, tools) => {
    const said = await served(tools).call(
      "finish_task",
      status === undefined ? { summary } : { summary, status },
    );
    turn.say(said.text);
  };

/** Works until something stops it. */
const holds: Act = async (turn) => {
  turn.say("Working.");
  await new Promise<void>((resolve) =>
    turn.signal.addEventListener("abort", () => resolve(), { once: true }),
  );
};

/** A turn that fails, as a runtime's does when its model cannot be reached. */
const fails: Act = async () => {
  throw new Error("the model could not be reached");
};

/** What a turn waits for; a stop ends the wait, as a stop ends the turn. */
function waitFor(turn: ScriptedTurn, what: Promise<void>): Promise<void> {
  return Promise.race([
    what,
    new Promise<void>((resolve) =>
      turn.signal.addEventListener("abort", () => resolve(), { once: true }),
    ),
  ]);
}

/** Wait until `ready`, unless the turn is stopped first. */
const see = (turn: ScriptedTurn, ready: () => boolean, what: string) =>
  waitFor(turn, until(ready, what));

/** A promise a test opens when it is ready: a turn waits on it. */
function latch(): { wait: Promise<void>; open(): void } {
  let open!: () => void;
  const wait = new Promise<void>((resolve) => (open = resolve));
  return { wait, open };
}

/** Hold the turn until the test opens the latch. */
async function holdsUntil(
  turn: ScriptedTurn,
  latch: {
    wait: Promise<void>;
  },
): Promise<void> {
  turn.say("Working.");
  await waitFor(turn, latch.wait);
}

/** The number of the task a run's prompt is about. */
const numberOf = (input: string): number =>
  Number(/#\d+/.exec(input)?.[0]?.slice(1));

/** The turns a model was given, by the task each is about. */
const tasksTold = (worker: { told: Told[] }): number[] =>
  worker.told.map((told) => numberOf(told.input));

/* ---------------------------------------------------------------- a repository */

const WHO = ["-c", "user.name=Tests", "-c", "user.email=tests@example.invalid"];
const git = (cwd: string, ...args: string[]): string =>
  execFileSync("git", ["-C", cwd, ...WHO, ...args], {
    encoding: "utf8",
  }).trim();

/** A repository with one commit on `main`; one that is there already is left as it is. */
function repository(dir: string): void {
  if (existsSync(join(dir, ".git"))) return;
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "--quiet", "-b", "main");
  writeFileSync(join(dir, "README.md"), "# Repo\n");
  git(dir, "add", ".");
  git(dir, "commit", "--quiet", "-m", "First");
}

/** The worktrees git knows of a repository, with their branches. */
function worktrees(repo: string): { path: string; branch: string | null }[] {
  return git(repo, "worktree", "list", "--porcelain")
    .split("\n\n")
    .map((block) => ({
      path: /^worktree (.+)$/m.exec(block)![1]!,
      branch: /^branch refs\/heads\/(.+)$/m.exec(block)?.[1] ?? null,
    }));
}

/* ---------------------------------------------------------------- reading */

/** The page the client holds for a task, as it stands now. */
const heldTask = (world: World, id: string) =>
  section<TaskDetailSections["task"]>(world.client, `tasks.${id}`, "task");

const runsOf = (world: World, id: string): TaskRunView[] =>
  heldTask(world, id)?.runs ?? [];

const runOf = (world: World, id: string, at = -1): TaskRunView | undefined =>
  runsOf(world, id).at(at);

const logOf = (world: World, id: string): TaskActivityView[] =>
  section<TaskDetailSections["activity"]>(
    world.client,
    `tasks.${id}`,
    "activity",
  ) ?? [];

/** The kinds of what happened on a task, oldest first. */
const kindsOf = (world: World, id: string): string[] =>
  logOf(world, id).map((entry) => entry.kind);

/** The task's page, once the client follows it. */
async function page(world: World, id: string) {
  world.client.wire.subscribe(`tasks.${id}`);
  await until(() => heldTask(world, id) !== undefined, `the page of ${id}`);
  return heldTask(world, id)!;
}

/** Wait until the task reads `status`, and give its page. */
async function taskIs(world: World, id: string, status: string) {
  await until(
    () => heldTask(world, id)?.status === status,
    `task ${id} to read ${status} (it reads ${heldTask(world, id)?.status})`,
  );
  return heldTask(world, id)!;
}

/** Wait until a task's run (`at`: the last by default) is one of `statuses`, and give it. */
async function runIs(
  world: World,
  id: string,
  statuses: string | readonly string[],
  at = -1,
): Promise<TaskRunView> {
  const wanted = typeof statuses === "string" ? [statuses] : statuses;
  const read = () => runOf(world, id, at);
  await until(
    () => wanted.includes(read()?.status ?? "nothing"),
    `run of task ${id} to be ${wanted.join(" or ")} (it reads ${
      read()?.status ?? "nothing"
    }${read()?.queueReason === null ? "" : ` for ${read()?.queueReason}`}: ${
      read()?.error ?? ""
    })`,
  );
  return read()!;
}

/** Say a task was an agent's making, as the row of a conversation's tool would read. */
const madeBy = (world: World, task: { id: string }, agent: AgentView) =>
  world.host.store.run(
    "UPDATE task SET created_by_agent = ? WHERE id = ?",
    agent.id,
    task.id,
  );

/** Wait until the run's turn is under way, so that a stop or a steer finds it. */
async function turnUnderWay(world: World, sessionId: string) {
  world.client.wire.subscribe(`sessions.${sessionId}`);
  await until(
    () => world.core(sessionId)?.running === true,
    "the run's turn to be under way",
  );
}

/* ---------------------------------------------------------------- a place to work */

interface Yard {
  world: World;
  /** The project's repository. */
  repo: string;
  agent: AgentView;
  /** The agents made beside the first, in the group too. */
  others: AgentView[];
  project: ProjectView;
  conversation: ConversationSummary;
  /** A task for the agent in the project, in a worktree unless the call says otherwise. */
  task(fields: Record<string, unknown>): Promise<BoardTaskDetail>;
}

/** A host, an agent on `claude`, and a project for a directory of its own. */
async function yard(options: {
  runtimes: readonly Runtime[];
  dataDir?: string | undefined;
  isRepository?: WorldOptions["isRepository"];
  git?: string | undefined;
  /** The project's directory is no repository. */
  plain?: boolean;
  /** The first agent: its name, and the runtime it is on. */
  name?: string;
  runtime?: string;
  /** More agents, each in the group with the first. */
  others?: { name: string; runtime: string }[];
}): Promise<Yard> {
  const world = await World.start({
    runtimes: registryOf(...options.runtimes),
    ...(options.dataDir === undefined ? {} : { dataDir: options.dataDir }),
    ...(options.isRepository === undefined
      ? {}
      : { isRepository: options.isRepository }),
    ...(options.git === undefined ? {} : { git: options.git }),
  });
  const repo = join(world.dataDir, "repo");
  if (options.plain === true) mkdirSync(repo, { recursive: true });
  else repository(repo);
  const agent = await world.agent(options.name ?? "Ada", options.runtime);
  const others: AgentView[] = [];
  for (const other of options.others ?? [])
    others.push(await world.agent(other.name, other.runtime));
  const { project } = await world.project(repo);
  const conversation = await world.conversation(project.id, [
    agent.id,
    ...others.map((member) => member.id),
  ]);
  const task = async (fields: Record<string, unknown>) =>
    (
      await world.call<TaskResults["create"]>("tasks", "create", {
        conversationId: conversation.id,
        tasks: [{ assignee: agent.id, ...fields }],
      })
    ).tasks[0]!;
  return { world, repo, agent, others, project, conversation, task };
}

/** Where a run works, in the words it is told. */
const workingIn = (cwd: string, branch: string | null): string =>
  branch === null
    ? `You work in the project's directory, ${cwd}, itself: your changes are made in place.`
    : `You work in ${cwd}, a git worktree of the project on the branch ${branch}. Commit your work there; the worktree stays after you finish, for the user to review. The worktree is a new checkout: files the project ignores (node_modules, .env) are not in it, so install whatever the task needs.`;

/**
 * What a run is told first: the brief, whole, as a model reads it. A task from nowhere (a
 * project's page) has no conversation it came from; a project the user described has its section.
 */
function brief(
  task: BoardTaskView,
  conversation: ConversationSummary | undefined,
  cwd: string,
  branch: string | null,
  project?: string,
): string {
  return [
    `You are the executor of task #${task.number}, "${task.title}". This is a session of its own: you have no memory of the conversation the task came from, and everything you need is here.`,
    `## The task\n\n${
      (task as BoardTaskDetail).description?.trim() === "" ||
      (task as BoardTaskDetail).description === undefined
        ? "(no description)"
        : (task as BoardTaskDetail).description.trim()
    }`,
    conversation === undefined
      ? undefined
      : `It came from the conversation "${conversation.name}" (id ${conversation.id}); your result is posted there.`,
    project === undefined
      ? undefined
      : `## The project\n\nThe user's own description of the project you are working in, written for the agents that take its tasks:\n\n${project}`,
    `## Where you work\n\n${workingIn(cwd, branch)}`,
    `## Reporting\n\n- comment_task posts a progress note or a question on the task.\n- When the work is done, or you cannot go on without the user, call finish_task with a summary: what you did, the result, and what the user should check. It moves the task to review and posts the summary in the conversation. A run that stops without calling it is reminded once, then fails.\n- The user may comment on the task while you work; their comments reach you as messages, and a comment left once this run has ended wakes another one, in this session. Other agents the user mentions on the task answer in its thread; their answers reach you while you work.\n- Merging (opening a pull request) is decided after review: do not merge into the main branch unless the task says to.\n- get_task shows the whole task with its timeline.`,
  ]
    .filter((part) => part !== undefined)
    .join("\n\n");
}

/** What a run that carries the task on is told: the task and the project are already above it. */
function carryOn(
  task: BoardTaskView,
  cwd: string,
  branch: string | null,
  standing: "in_review" | "blocked" | "other",
  hasWords: boolean,
): string {
  const said = {
    in_review:
      "It is in review: you reported it, and what follows is the user's answer to that — a change " +
      "they want on top of what you did, or the thing you asked them for.",
    blocked:
      "You stopped because you needed the user. What follows is what they said, which may be the " +
      "answer you were waiting for.",
    other: `It is [${task.status}] and being worked on: what follows is what people on the task want of it now.`,
  };
  return [
    `You are the executor of task #${task.number}, "${task.title}", again. This is the session your earlier run worked in: what you read, changed and reported above is your own work, and the task came back to you because something was said on it.`,
    `## Where the task stands\n\n${said[standing]}\n\nRead what is above before you read the project again, and do not redo what you already did. get_task shows the whole task with its timeline, including anything changed since you were first briefed.`,
    `## Where you work\n\n${workingIn(cwd, branch)}`,
    `## Reporting\n\n- comment_task posts a progress note or a question on the task.\n- When this round is done, or you cannot go on without the user, call finish_task with a summary: what you did, the result, and what the user should check. It moves the task to review and posts the summary in the conversation. A run that stops without calling it is reminded once, then fails.\n- Merging (opening a pull request) is decided after review: do not merge into the main branch unless the task says to.`,
    hasWords
      ? "What was said on the task is below."
      : "Nothing was left for you to read below it: open get_task, and answer what its timeline last asked of the task.",
  ].join("\n\n");
}

/** What an agent mentioned on a task is told, before the comment that called it. */
function mentioned(
  task: BoardTaskView,
  name: string,
  executor: string | undefined,
  cwd: string,
  branch: string | null,
  description: string,
): string {
  return [
    `You are ${name}, and you were mentioned on task #${task.number}, "${task.title}". ${executor === undefined ? "Another agent" : executor} is its executor and does the work; the user asked for you in the task's thread. You are not taking the task over: read it, look at the work if that helps, and answer.`,
    `## The task\n\n${description.trim() === "" ? "(no description)" : description.trim()}`,
    `## Where the work is\n\n${cwd}${branch === null ? "" : ` (the branch ${branch})`}. The executor works there too: change nothing unless the comment asks you to.`,
    `## Answering\n\n- comment_task posts your answer in the task's thread, in your name; the user and the executor read it there. When you have answered, stop: there is nothing to finish, and you are woken again in this session the next time you are mentioned.\n- If you stop without comment_task, what you said last is posted as your answer.\n- get_task shows the whole task with its timeline.`,
    "What you were asked is below.",
  ].join("\n\n");
}

/** What a run that stops without reporting is told. */
const NUDGE =
  "You stopped without calling finish_task. If the task is done, or you cannot go on without " +
  "the user, call finish_task now with a summary of where it stands; otherwise carry on.";

/** What a run the restart left going is said to have ended with. */
const REMEMBERED = "The host restarted before this run finished.";

const claude = (turn: Turn) => runtimeOf("claude", turn, "Claude Code");
const codex = (turn: Turn) => runtimeOf("codex", turn, "Codex");

/** A comment from the user, as a run reads it. */
const commentFrom = (who: string, number: number, body: string): string =>
  `A comment from ${who} on task #${number}:\n\n${body}`;

/* ---------------------------------------------------------------- starting and reporting */

describe("a task's run", () => {
  it("starts in a worktree of the project, and the task is in progress", async () => {
    const looked = latch();
    const ada = model(async (turn, tools) => {
      await holdsUntil(turn, looked);
      await finishes("Added hello.txt.")(turn, tools);
    });
    const { world, repo, agent, project, conversation, task } = await yard({
      runtimes: [claude(ada.turn)],
    });
    try {
      const made = await task({
        title: "Greet",
        description: "Say hello in hello.txt.",
      });
      await page(world, made.id);
      const run = await runIs(world, made.id, "running");

      // The task, as the board shows it.
      const path = join(world.dataDir, "worktrees", project.id, "task-1");
      expect(heldTask(world, made.id)).toMatchObject({
        status: "in_progress",
        runStatus: "running",
        workspace: {
          mode: "worktree",
          base: null,
          branch: "setsuna/task-1",
          path,
        },
      });
      expect(heldTask(world, made.id)!.runStartedAt).toBe(run.startedAt);
      expect(run).toMatchObject({
        agentId: null,
        machineId: world.host.store.value<string>(
          "SELECT id FROM machine WHERE kind = 'primary'",
        ),
        queueReason: null,
        continuesRunId: null,
        workspace: path,
        nudged: false,
        error: null,
        finishedAt: null,
      });

      // The worktree is git's, on the task's branch, where the project is.
      expect(worktrees(repo)).toContainEqual({
        path,
        branch: "setsuna/task-1",
      });
      expect(git(path, "rev-parse", "HEAD")).toBe(
        git(repo, "rev-parse", "HEAD"),
      );
      expect(git(path, "status", "--porcelain")).toBe("");

      // What the executor was told, and where: in a session of the task's own, in no conversation.
      expect(ada.told).toHaveLength(1);
      expect(ada.told[0]).toMatchObject({ cwd: path, served: true });
      expect(ada.told[0]!.input).toBe(
        brief(made, conversation, path, "setsuna/task-1"),
      );
      const sessionId = run.sessionId!;
      expect(
        world.host.store.get<{
          conversation_id: string | null;
          task_id: string | null;
          cwd: string;
        }>(
          "SELECT conversation_id, task_id, cwd FROM session WHERE id = ?",
          sessionId,
        ),
      ).toEqual({ conversation_id: null, task_id: made.id, cwd: path });
      // The conversation's own member still points at no session: this one is nobody's side of it.
      expect(world.members(conversation.id)[0]!.sessionId).toBe(null);

      // The run's log is the session's transcript, which the client follows.
      await turnUnderWay(world, sessionId);
      expect(world.core(sessionId)).toMatchObject({
        session: sessionId,
        cwd: path,
        running: true,
      });
      looked.open();
      await until(
        () => world.core(sessionId)?.running === false,
        "the run's session to be quiet",
      );
      expect(
        world
          .transcript(sessionId)
          .map((row) => row.message.role)
          .filter((role) => role === "user" || role === "assistant"),
      ).toEqual(["user", "assistant"]);

      // It ends with the report: the task is in review, the summary a comment of the executor's,
      // and the same words where the task came from.
      const done = await runIs(world, made.id, "completed");
      expect(done.finishedAt).not.toBe(null);
      expect(await taskIs(world, made.id, "in_review")).toMatchObject({
        runStatus: "completed",
      });
      // In eta's order: the task is in progress from the moment the run truly starts, and the
      // entry that says the run started follows.
      const log = logOf(world, made.id);
      expect(log.map((entry) => entry.kind)).toEqual([
        "created",
        "run_queued",
        "status",
        "run_started",
        "comment",
        "status",
        "run_completed",
      ]);
      expect(log[1]).toMatchObject({
        runId: run.id,
        actor: { kind: "system", agentId: null },
      });
      expect(log[2]).toMatchObject({
        data: { from: "todo", to: "in_progress" },
        actor: { kind: "system", agentId: null },
      });
      expect(log[3]).toMatchObject({
        runId: run.id,
        data: { workspace: path },
        actor: { kind: "system", agentId: null },
      });
      expect(log[4]).toMatchObject({
        body: "Added hello.txt.",
        actor: { kind: "agent", agentId: agent.id },
      });
      expect(log[5]).toMatchObject({
        data: { from: "in_progress", to: "in_review" },
        actor: { kind: "agent", agentId: agent.id },
      });
      expect(log[6]).toMatchObject({ runId: run.id, body: null });
      const posted = world
        .timeline(conversation.id)
        .find((row) => row.agentId === agent.id);
      expect(posted).toMatchObject({
        author: "agent",
        text: "#1 Greet\n\nAdded hello.txt.",
        data: { event: "task_result", taskId: made.id },
      });
    } finally {
      looked.open();
      await world.stop();
    }
  });

  it("moves the task to blocked, not to review, when the executor cannot go on", async () => {
    const ada = model(finishes("I need the key to the door.", "blocked"));
    const { world, task } = await yard({ runtimes: [claude(ada.turn)] });
    try {
      const made = await task({ title: "Open the door" });
      await page(world, made.id);
      const run = await runIs(world, made.id, "completed");
      expect(await taskIs(world, made.id, "blocked")).toMatchObject({
        runStatus: "completed",
      });
      expect(run.error).toBe(null);
      expect(logOf(world, made.id)).toContainEqual(
        expect.objectContaining({
          kind: "status",
          data: { from: "in_progress", to: "blocked" },
        }),
      );
      expect(logOf(world, made.id)).toContainEqual(
        expect.objectContaining({
          kind: "comment",
          body: "I need the key to the door.",
        }),
      );
    } finally {
      await world.stop();
    }
  });

  it("carries a task in review on when the user comments on it: the same session, told where the task stands", async () => {
    const settled = latch();
    const ada = model(finishes("First pass."), async (turn, tools) => {
      turn.say("On it again.");
      await waitFor(turn, settled.wait);
      await finishes("Second pass.")(turn, tools);
    });
    const { world, task } = await yard({ runtimes: [claude(ada.turn)] });
    try {
      const made = await task({ title: "Greet", description: "Say hello." });
      await page(world, made.id);
      const first = await runIs(world, made.id, "completed");
      await taskIs(world, made.id, "in_review");

      await world.call("tasks", "comment", {
        taskId: made.id,
        body: "Please add a goodbye too.",
      });
      // Back at work: the status follows the run that starts, not the comment.
      const second = await runIs(world, made.id, "running", 1);
      expect(await taskIs(world, made.id, "in_progress")).toMatchObject({
        runStatus: "running",
      });
      expect(second).toMatchObject({
        continuesRunId: first.id,
        sessionId: first.sessionId,
        workspace: first.workspace,
        agentId: null,
        nudged: false,
      });
      expect(ada.told).toHaveLength(2);
      expect(ada.told[1]!.input).toBe(
        `${carryOn(made, first.workspace!, "setsuna/task-1", "in_review", true)}\n\n${commentFrom("the user", 1, "Please add a goodbye too.")}`,
      );
      expect(await taskIs(world, made.id, "in_progress")).toMatchObject({
        runStatus: "running",
      });

      settled.open();
      await runIs(world, made.id, "completed", 1);
      expect(await taskIs(world, made.id, "in_review")).toMatchObject({
        runStatus: "completed",
      });
      expect(runsOf(world, made.id)).toHaveLength(2);
      expect(
        logOf(world, made.id)
          .filter((entry) => entry.kind === "comment")
          .map((entry) => entry.body),
      ).toEqual(["First pass.", "Please add a goodbye too.", "Second pass."]);
    } finally {
      settled.open();
      await world.stop();
    }
  });

  it("tells the executor, in its first brief alone, what the user wrote about the project", async () => {
    const DESCRIPTION =
      "Run the tests with `pnpm test`. Nothing under legacy/ is used any more.";
    const ada = model(finishes("First pass."), finishes("Second pass."));
    const { world, agent, project } = await yard({
      runtimes: [claude(ada.turn)],
    });
    try {
      await world.call<ProjectResults["update"]>("projects", "update", {
        projectId: project.id,
        description: DESCRIPTION,
      });
      // Made from the project's page: nothing above it, no conversation it came from.
      const { tasks } = await world.call<TaskResults["create"]>(
        "tasks",
        "create",
        {
          projectId: project.id,
          tasks: [
            { title: "Greet", description: "Say hello.", assignee: agent.id },
          ],
        },
      );
      const made = tasks[0]!;
      await page(world, made.id);
      const first = await runIs(world, made.id, "completed");
      expect(heldTask(world, made.id)).toMatchObject({
        projectId: project.id,
        conversationId: null,
        originConversationId: null,
        status: "in_review",
      });
      // The brief: the task, the project as the user described it, where it works, how to report.
      expect(ada.told).toHaveLength(1);
      expect(ada.told[0]!.input).toBe(
        brief(made, undefined, first.workspace!, "setsuna/task-1", DESCRIPTION),
      );

      // A run that carries the task on is told where the task stands: the project is above it
      // already, and is not said again.
      await world.call("tasks", "comment", {
        taskId: made.id,
        body: "Add a goodbye too.",
      });
      const second = await runIs(world, made.id, "completed", 1);
      expect(second).toMatchObject({ continuesRunId: first.id });
      expect(ada.told).toHaveLength(2);
      expect(ada.told[1]!.input).toBe(
        `${carryOn(made, first.workspace!, "setsuna/task-1", "in_review", true)}\n\n${commentFrom("the user", 1, "Add a goodbye too.")}`,
      );
      expect(ada.told[1]!.input).not.toContain("## The project");
    } finally {
      await world.stop();
    }
  });

  it("gives a run that is working the user's comment in its turn", async () => {
    const ada = model(async (turn, tools) => {
      turn.say("Working.");
      await see(turn, () => turn.steered.length > 0, "the comment to arrive");
      await finishes(`Done, with: ${turn.steered.join(" ").trim()}`)(
        turn,
        tools,
      );
    });
    const { world, task } = await yard({ runtimes: [claude(ada.turn)] });
    try {
      const made = await task({ title: "Greet", description: "Say hello." });
      await page(world, made.id);
      const run = await runIs(world, made.id, "running");
      await turnUnderWay(world, run.sessionId!);

      await world.call("tasks", "comment", {
        taskId: made.id,
        body: "Make it two lines.",
      });
      await runIs(world, made.id, "completed");

      // One run: the comment joined the turn that was working.
      expect(runsOf(world, made.id)).toHaveLength(1);
      expect(ada.told).toHaveLength(1);
      expect(ada.told[0]!.steered).toEqual([
        commentFrom("the user", 1, "Make it two lines."),
      ]);
      expect(await taskIs(world, made.id, "in_review")).toMatchObject({
        runStatus: "completed",
      });
      expect(
        logOf(world, made.id).find(
          (entry) => entry.kind === "comment" && entry.actor.kind === "agent",
        )!.body,
      ).toBe(`Done, with: ${commentFrom("the user", 1, "Make it two lines.")}`);
    } finally {
      await world.stop();
    }
  });

  it("keeps what was said on a task whose run waits for a slot, and tells the run when it starts", async () => {
    const gates = [latch(), latch()];
    const ada = model(async (turn, tools) => {
      const number = numberOf(turn.input);
      if (number < 3) await holdsUntil(turn, gates[number - 1]!);
      await finishes("Done.")(turn, tools);
    });
    const { world, project, conversation, task } = await yard({
      runtimes: [claude(ada.turn)],
    });
    try {
      const made = [
        await task({ title: "Hold one", description: "One." }),
        await task({ title: "Hold two", description: "Two." }),
        await task({ title: "After", description: "Three." }),
      ];
      for (const one of made) await page(world, one.id);
      await runIs(world, made[0]!.id, "running");
      await runIs(world, made[1]!.id, "running");
      await until(
        () => runOf(world, made[2]!.id)?.queueReason === "machine_full",
        "the third run to wait for a slot",
      );
      expect(await taskIs(world, made[2]!.id, "todo")).toMatchObject({
        runStatus: "queued",
      });
      expect(tasksTold(ada)).toEqual([1, 2]);

      // Said while nothing can read it: it waits with the run, and does not ask for another.
      await world.call("tasks", "comment", {
        taskId: made[2]!.id,
        body: "Also say goodbye.",
      });
      expect(tasksTold(ada)).toEqual([1, 2]);
      expect(runsOf(world, made[2]!.id)).toHaveLength(1);

      gates[0]!.open();
      await runIs(world, made[0]!.id, "completed");
      await runIs(world, made[2]!.id, ["running", "completed"]);
      const path = join(world.dataDir, "worktrees", project.id, "task-3");
      expect(ada.told[2]!.input).toBe(
        `${brief(made[2]!, conversation, path, "setsuna/task-3")}\n\n${commentFrom("the user", 3, "Also say goodbye.")}`,
      );
      gates[1]!.open();
      await runIs(world, made[1]!.id, "completed");
      await runIs(world, made[2]!.id, "completed");
      expect(tasksTold(ada)).toEqual([1, 2, 3]);
    } finally {
      gates[0]!.open();
      gates[1]!.open();
      await world.stop();
    }
  });

  it("reminds a run that stops without finish_task once, then fails it", async () => {
    const ada = model(says("I believe I am done."), says("Nothing more."));
    const { world, conversation, task } = await yard({
      runtimes: [claude(ada.turn)],
    });
    try {
      const made = await task({ title: "Greet", description: "Say hello." });
      await page(world, made.id);
      const failed = await runIs(world, made.id, "failed");
      expect(failed).toMatchObject({
        nudged: true,
        error: "The run ended without calling finish_task.",
      });
      expect(ada.told.map((told) => told.input)).toEqual([
        brief(made, conversation, failed.workspace!, "setsuna/task-1"),
        NUDGE,
      ]);
      expect(kindsOf(world, made.id)).toContain("run_nudged");
      // A failure moves the task's status not at all.
      expect(await taskIs(world, made.id, "in_progress")).toMatchObject({
        runStatus: "failed",
      });
    } finally {
      await world.stop();
    }
  });

  it("ends well a run that reports after the reminder", async () => {
    const ada = model(says("Done, I think."), finishes("Really done."));
    const { world, task } = await yard({ runtimes: [claude(ada.turn)] });
    try {
      const made = await task({ title: "Greet" });
      await page(world, made.id);
      expect(await runIs(world, made.id, "completed")).toMatchObject({
        nudged: true,
      });
      expect(await taskIs(world, made.id, "in_review")).toMatchObject({
        runStatus: "completed",
      });
    } finally {
      await world.stop();
    }
  });
});

/* ---------------------------------------------------------------- what a run does not change */

describe("what a run does not change", () => {
  it("leaves the task where it is when the run fails", async () => {
    const ada = model(fails);
    const { world, task } = await yard({ runtimes: [claude(ada.turn)] });
    try {
      const made = await task({ title: "Greet", description: "Say hello." });
      await page(world, made.id);
      const failed = await runIs(world, made.id, "failed");
      // Why, in a sentence a person reads; the runtime's own words go to the host's log.
      expect(failed.sessionId).not.toBe(null);
      expect(failed.error).toMatch(/Claude Code/);
      expect(world.logs.join("\n")).toContain("the model could not be reached");
      expect(kindsOf(world, made.id)).toEqual([
        "created",
        "run_queued",
        "status",
        "run_started",
        "run_failed",
      ]);
      expect(await taskIs(world, made.id, "in_progress")).toMatchObject({
        runStatus: "failed",
      });
      // Nothing starts again by itself.
      expect(runsOf(world, made.id)).toHaveLength(1);
    } finally {
      await world.stop();
    }
  });

  it("leaves the task where it is when the run is interrupted", async () => {
    const ada = model(holds);
    const { world, task } = await yard({ runtimes: [claude(ada.turn)] });
    try {
      const made = await task({ title: "Greet", description: "Say hello." });
      await page(world, made.id);
      const run = await runIs(world, made.id, "running");
      await turnUnderWay(world, run.sessionId!);

      const { task: after } = await world.call<TaskResults["interrupt"]>(
        "tasks",
        "interrupt",
        { taskId: made.id, runId: run.id },
      );
      expect(after.status).toBe("in_progress");
      expect(await runIs(world, made.id, "interrupted")).toMatchObject({
        id: run.id,
        error: "Stopped by the user.",
      });
      expect(logOf(world, made.id)).toContainEqual(
        expect.objectContaining({
          kind: "run_interrupted",
          runId: run.id,
          body: "Stopped by the user.",
        }),
      );
      await until(
        () => world.core(run.sessionId!)?.running === false,
        "the stopped run's session to be quiet",
      );
      expect(await taskIs(world, made.id, "in_progress")).toMatchObject({
        runStatus: "interrupted",
      });

      // A run that ended cannot be stopped again, and one that is not there cannot at all.
      await expect(
        world.call("tasks", "interrupt", {
          taskId: made.id,
          runId: run.id,
        }),
      ).rejects.toThrow(/this run has already ended/);
      await expect(
        world.call("tasks", "interrupt", {
          taskId: made.id,
          runId: "no-such-run",
        }),
      ).rejects.toThrow(/no such run: no-such-run/);
    } finally {
      await world.stop();
    }
  });

  it("stops a run that waits before it ever starts", async () => {
    const ada = model(async (turn, tools) => {
      if (numberOf(turn.input) < 3) await holds(turn, tools);
      await finishes("Done.")(turn, tools);
    });
    const { world, task } = await yard({ runtimes: [claude(ada.turn)] });
    try {
      const made = [
        await task({ title: "One" }),
        await task({ title: "Two" }),
        await task({ title: "Three" }),
      ];
      for (const one of made) await page(world, one.id);
      await runIs(world, made[0]!.id, "running");
      await runIs(world, made[1]!.id, "running");
      const waiting = runOf(world, made[2]!.id)!;
      await until(
        () => runOf(world, made[2]!.id)?.queueReason === "machine_full",
        "the third run to wait",
      );
      await world.call("tasks", "interrupt", {
        taskId: made[2]!.id,
        runId: waiting.id,
      });
      expect(await runIs(world, made[2]!.id, "interrupted")).toMatchObject({
        id: waiting.id,
        sessionId: null,
        error: "Stopped by the user.",
      });
      expect(await taskIs(world, made[2]!.id, "todo")).toMatchObject({
        runStatus: "interrupted",
      });
      expect(tasksTold(ada)).toEqual([1, 2]);
    } finally {
      await world.stop();
    }
  });
});

/* ---------------------------------------------------------------- runs by hand */

describe("runs by hand", () => {
  it("reruns a task in a session that remembers nothing, on the worktree it already has", async () => {
    let kept = "";
    const looked = latch();
    const ada = model(
      async (turn, tools) => {
        const cwd = turn.options.cwd!;
        writeFileSync(join(cwd, "hello.txt"), "Hello.\n");
        git(cwd, "add", ".");
        git(cwd, "commit", "--quiet", "-m", "Greet");
        await finishes("First pass.")(turn, tools);
      },
      async (turn, tools) => {
        // The first run's commit is where it left it.
        kept = readFileSync(join(turn.options.cwd!, "hello.txt"), "utf8");
        turn.say("On it again.");
        await waitFor(turn, looked.wait);
        await finishes("Second pass.")(turn, tools);
      },
    );
    const { world, repo, task } = await yard({ runtimes: [claude(ada.turn)] });
    try {
      const made = await task({
        title: "Greet",
        description: "Say hello in hello.txt.",
      });
      await page(world, made.id);
      // The first run is quick: it commits, reports and is done.
      const first = await runIs(world, made.id, ["running", "completed"]);
      await runIs(world, made.id, "completed");
      await taskIs(world, made.id, "in_review");
      const path = first.workspace!;
      expect(git(path, "log", "--oneline", "-1")).toMatch(/Greet$/);

      const again = await world.call<TaskResults["rerun"]>("tasks", "rerun", {
        taskId: made.id,
      });
      // It may already be starting: a free slot is taken at once.
      expect(["queued", "starting"]).toContain(again.run.status);
      expect(again.run).toMatchObject({
        agentId: null,
        sessionId: null,
        continuesRunId: null,
        workspace: null,
      });
      expect(again.run).not.toHaveProperty("taskId");
      const second = await runIs(world, made.id, "running", 1);
      expect(await taskIs(world, made.id, "in_progress")).toMatchObject({
        runStatus: "running",
      });
      expect(second).toMatchObject({
        continuesRunId: null,
        workspace: path,
      });
      expect(second.sessionId).not.toBe(first.sessionId);
      expect(ada.told).toHaveLength(2);
      expect(ada.told[1]).toMatchObject({ cwd: path, steered: [] });
      // Told the whole brief again: it remembers nothing.
      expect(ada.told[1]!.input).toBe(ada.told[0]!.input);
      looked.open();
      await runIs(world, made.id, "completed", 1);
      expect(kept).toBe("Hello.\n");
      // The worktree is the first run's: git knows one for the task, not two.
      expect(worktrees(repo)).toEqual([
        { path: repo, branch: "main" },
        { path, branch: "setsuna/task-1" },
      ]);
    } finally {
      looked.open();
      await world.stop();
    }
  });
  it("refuses to rerun a task that has a run that has not ended", async () => {
    const ada = model(holds);
    const { world, task } = await yard({ runtimes: [claude(ada.turn)] });
    try {
      const made = await task({ title: "Greet" });
      await page(world, made.id);
      await runIs(world, made.id, "running");
      await expect(
        world.call("tasks", "rerun", { taskId: made.id }),
      ).rejects.toThrow(/this task already has a run that has not ended/);
      expect(runsOf(world, made.id)).toHaveLength(1);
      await expect(
        world.call("tasks", "rerun", { taskId: "no-such-task" }),
      ).rejects.toThrow(/no such task: no-such-task/);
    } finally {
      await world.stop();
    }
  });
});

/* ---------------------------------------------------------------- the queue */

describe("the queue", () => {
  it("waits to start until what the task waits for is resolved", async () => {
    const gate = latch();
    const ada = model(async (turn, tools) => {
      if (numberOf(turn.input) === 1) await holdsUntil(turn, gate);
      await finishes(`Done: ${numberOf(turn.input)}.`)(turn, tools);
    });
    const { world, task } = await yard({ runtimes: [claude(ada.turn)] });
    try {
      const first = await task({ title: "First" });
      const second = await task({
        title: "Second",
        dependsOn: [{ task: "#1" }],
      });
      await page(world, first.id);
      await page(world, second.id);
      await runIs(world, first.id, "running");
      await until(
        () => runOf(world, second.id)?.queueReason === "waiting_deps",
        "the second run to wait for the first task",
      );
      expect(await taskIs(world, second.id, "todo")).toMatchObject({
        runStatus: "queued",
      });
      expect(kindsOf(world, second.id)).toEqual([
        "created",
        "dependency",
        "run_queued",
      ]);
      expect(tasksTold(ada)).toEqual([1]);

      gate.open();
      await runIs(world, first.id, "completed");
      await taskIs(world, first.id, "in_review");
      await runIs(world, second.id, "completed");
      expect(tasksTold(ada)).toEqual([1, 2]);
      expect(await taskIs(world, second.id, "in_review")).toMatchObject({
        runStatus: "completed",
      });
    } finally {
      gate.open();
      await world.stop();
    }
  });

  it("runs two at a time on the machine, and queues the rest until a run ends", async () => {
    const gates = [latch(), latch(), latch()];
    const ada = model(async (turn, tools) => {
      const number = numberOf(turn.input);
      await holdsUntil(turn, gates[number - 1]!);
      await finishes(`Done: ${number}.`)(turn, tools);
    });
    const { world, task } = await yard({ runtimes: [claude(ada.turn)] });
    try {
      const made = [
        await task({ title: "One" }),
        await task({ title: "Two" }),
        await task({ title: "Three" }),
      ];
      for (const one of made) await page(world, one.id);
      await runIs(world, made[0]!.id, "running");
      await runIs(world, made[1]!.id, "running");
      await until(
        () => runOf(world, made[2]!.id)?.queueReason === "machine_full",
        "the third run to wait for the machine",
      );
      // Until it truly starts, the third task is where it was made.
      expect(await taskIs(world, made[2]!.id, "todo")).toMatchObject({
        runStatus: "queued",
      });
      expect(tasksTold(ada)).toEqual([1, 2]);

      gates[0]!.open();
      await runIs(world, made[0]!.id, "completed");
      await runIs(world, made[2]!.id, "running");
      expect(await taskIs(world, made[2]!.id, "in_progress")).toMatchObject({
        runStatus: "running",
      });
      expect(tasksTold(ada)).toEqual([1, 2, 3]);

      gates[1]!.open();
      gates[2]!.open();
      for (const one of made) await runIs(world, one.id, "completed");
    } finally {
      for (const gate of gates) gate.open();
      await world.stop();
    }
  });

  it("blocks a task whose dependency is cancelled, and starts it once the dependency is gone", async () => {
    const ada = model(async (turn, tools) => {
      if (numberOf(turn.input) === 1) return holds(turn, tools);
      await finishes("Done: second.")(turn, tools);
    });
    const { world, task } = await yard({ runtimes: [claude(ada.turn)] });
    try {
      const first = await task({ title: "First" });
      const second = await task({
        title: "Second",
        dependsOn: [{ task: "#1" }],
      });
      await page(world, first.id);
      await page(world, second.id);
      await runIs(world, first.id, "running");
      await until(
        () => runOf(world, second.id)?.queueReason === "waiting_deps",
        "the second run to wait for the first task",
      );

      // What it waits for will never be done: the first task's run stops, and the second is
      // blocked, its own run withdrawn before it started.
      await world.call("tasks", "update", {
        taskId: first.id,
        status: "cancelled",
      });
      expect(await runIs(world, first.id, "interrupted")).toMatchObject({
        error: "The task is cancelled.",
      });
      expect(await taskIs(world, second.id, "blocked")).toMatchObject({
        runStatus: "interrupted",
      });
      expect(await runIs(world, second.id, "interrupted")).toMatchObject({
        sessionId: null,
      });
      expect(logOf(world, second.id)).toContainEqual(
        expect.objectContaining({
          kind: "dependency",
          data: expect.objectContaining({ action: "blocked", number: 1 }),
          actor: { kind: "system", agentId: null },
        }),
      );
      expect(tasksTold(ada)).toEqual([1]);

      // The user lets it go: back to todo, and its work starts.
      await world.call("tasks", "removeDependency", {
        taskId: second.id,
        dependsOn: "#1",
      });
      await runIs(world, second.id, ["running", "completed"], 1);
      await runIs(world, second.id, "completed", 1);
      expect(await taskIs(world, second.id, "in_review")).toMatchObject({
        runStatus: "completed",
      });
      expect(logOf(world, second.id)).toContainEqual(
        expect.objectContaining({
          kind: "dependency",
          data: expect.objectContaining({ action: "unblocked" }),
        }),
      );
      expect(tasksTold(ada)).toEqual([1, 2]);
    } finally {
      await world.stop();
    }
  });

  it("does not run a task that has subtasks: they run, and it takes its status from them", async () => {
    const ada = model(finishes("Step done."));
    const { world, agent, conversation } = await yard({
      runtimes: [claude(ada.turn)],
    });
    try {
      const { tasks } = await world.call<TaskResults["create"]>(
        "tasks",
        "create",
        {
          conversationId: conversation.id,
          tasks: [
            { title: "Plan", assignee: agent.id },
            { title: "Step", assignee: agent.id, under: 0 },
          ],
        },
      );
      const [parent, child] = tasks as [BoardTaskDetail, BoardTaskDetail];
      await page(world, parent.id);
      await page(world, child.id);
      await runIs(world, child.id, "completed");
      expect(runsOf(world, parent.id)).toEqual([]);
      expect(await taskIs(world, parent.id, "in_review")).toMatchObject({
        runStatus: null,
      });
      expect(heldTask(world, parent.id)!.runStartedAt).toBe(null);
      expect(tasksTold(ada)).toEqual([2]);
    } finally {
      await world.stop();
    }
  });

  it("does not start a run on a runtime that takes no tools from the host", async () => {
    const ada = model(finishes("Never said."));
    const picky: Runtime = {
      ...scriptedRuntime({
        id: "codex",
        brand: { name: "Codex", icon: null },
        turn: ada.turn,
      }),
      refusedSessionOptions: { mcpServers: "takes no tools from the host" },
    };
    const { world, task } = await yard({
      runtimes: [picky],
      runtime: "codex",
    });
    try {
      const made = await task({ title: "Greet", description: "Say hello." });
      await page(world, made.id);
      expect(await runIs(world, made.id, "failed")).toMatchObject({
        sessionId: null,
        error:
          "Codex, which Ada runs on, takes no tools from the host, so it cannot report on a task. Give the task to an agent on another runtime.",
      });
      // Nothing was opened for it: no turn, no session.
      expect(ada.told).toEqual([]);
      expect(
        Number(
          world.host.store.value<number>(
            "SELECT COUNT(*) FROM session WHERE task_id = ?",
            made.id,
          ),
        ),
      ).toBe(0);
      expect(kindsOf(world, made.id)).toEqual([
        "created",
        "run_queued",
        "run_failed",
      ]);
      expect(await taskIs(world, made.id, "todo")).toMatchObject({
        runStatus: "failed",
      });
    } finally {
      await world.stop();
    }
  });

  it("ends the runs a restart left going, as failures that say so, and starts the ones that waited", async () => {
    const gates = [latch(), latch()];
    const ada = model(async (turn, tools) => {
      const number = numberOf(turn.input);
      if (number < 3) await holdsUntil(turn, gates[number - 1]!);
      await finishes(`Done: ${number}.`)(turn, tools);
    });
    const runtimes = [claude(ada.turn)];
    const before = await yard({ runtimes });
    try {
      const made = [
        await before.task({ title: "Hold one" }),
        await before.task({ title: "Hold two" }),
        await before.task({ title: "After" }),
      ];
      for (const one of made) await page(before.world, one.id);
      await runIs(before.world, made[0]!.id, "running");
      await runIs(before.world, made[1]!.id, "running");
      await until(
        () => runOf(before.world, made[2]!.id)?.queueReason === "machine_full",
        "the third run to wait for the machine",
      );

      // The process under it goes: its client is cut off, and nothing of it is settled.
      before.world.client.close();
      const after = await yard({
        runtimes,
        dataDir: before.world.dataDir,
        name: "Bob",
      });
      try {
        for (const one of made) await page(after.world, one.id);
        for (const one of made.slice(0, 2)) {
          expect(await runIs(after.world, one.id, "failed")).toMatchObject({
            error: REMEMBERED,
          });
          expect(logOf(after.world, one.id)).toContainEqual(
            expect.objectContaining({
              kind: "run_failed",
              body: REMEMBERED,
            }),
          );
          expect(
            await taskIs(after.world, one.id, "in_progress"),
          ).toMatchObject({
            runStatus: "failed",
          });
          expect(runsOf(after.world, one.id)).toHaveLength(1);
        }
        // What waited for the machine starts on the new host.
        expect(
          await runIs(after.world, made[2]!.id, "completed"),
        ).toMatchObject({
          error: null,
        });
        expect(tasksTold(ada)).toEqual([1, 2, 3]);
      } finally {
        await after.world.halt();
      }
    } finally {
      for (const gate of gates) gate.open();
      await before.world.halt();
      rmSync(before.world.dataDir, { recursive: true, force: true });
    }
  });
});

/* ---------------------------------------------------------------- the worktree */

describe("the worktree", () => {
  it("takes a finished task's worktree away when it is clean, keeps a dirty one, and keeps every branch", async () => {
    const ada = model(async (turn, tools) => {
      const cwd = turn.options.cwd!;
      if (turn.input.includes('"Clean"')) {
        writeFileSync(join(cwd, "clean.txt"), "clean\n");
        git(cwd, "add", ".");
        git(cwd, "commit", "--quiet", "-m", "Clean");
      } else writeFileSync(join(cwd, "dirty.txt"), "dirty\n");
      await finishes("Done.")(turn, tools);
    });
    const { world, repo, task } = await yard({ runtimes: [claude(ada.turn)] });
    try {
      const clean = await task({ title: "Clean" });
      const dirty = await task({ title: "Dirty" });
      for (const one of [clean, dirty]) {
        await page(world, one.id);
        await runIs(world, one.id, "completed");
      }
      const cleanAt = runOf(world, clean.id)!.workspace!;
      const dirtyAt = runOf(world, dirty.id)!.workspace!;
      expect(
        worktrees(repo)
          .map((one) => one.path)
          .sort(),
      ).toEqual([repo, cleanAt, dirtyAt].sort());

      // Finished: a clean worktree goes; its branch, with what was committed, stays.
      await world.call("tasks", "update", {
        taskId: clean.id,
        status: "done",
      });
      await until(
        () => !worktrees(repo).some((one) => one.path === cleanAt),
        "the clean worktree to be taken away",
      );
      expect(existsSync(cleanAt)).toBe(false);
      expect(git(repo, "log", "--oneline", "-1", "setsuna/task-1")).toMatch(
        /Clean$/,
      );

      // A dirty one stays, with what was left in it: that is the work under review.
      await world.call("tasks", "update", {
        taskId: dirty.id,
        status: "done",
      });
      await taskIs(world, dirty.id, "done");
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(
        worktrees(repo)
          .map((one) => one.path)
          .sort(),
      ).toEqual([repo, dirtyAt].sort());
      expect(git(dirtyAt, "status", "--porcelain")).toBe("?? dirty.txt");
      expect(
        git(repo, "branch", "--list", "setsuna/task-*")
          .split("\n")
          // `*` is the checkout's own; `+` is one a worktree is on.
          .map((line) => line.replace(/^[*+]?\s*/, "").trim())
          .sort(),
      ).toEqual(["setsuna/task-1", "setsuna/task-2"]);
    } finally {
      await world.stop();
    }
  });

  it("starts where the task says, or where the task it waits for works, or at the project's HEAD", async () => {
    const ada = model(async (turn, tools) => {
      const number = numberOf(turn.input);
      if (number === 1) {
        const cwd = turn.options.cwd!;
        writeFileSync(join(cwd, "on-task.txt"), "on the task's branch\n");
        git(cwd, "add", ".");
        git(cwd, "commit", "--quiet", "-m", "On task");
      }
      await finishes(`Done: ${number}.`)(turn, tools);
    });
    const { world, repo, task } = await yard({ runtimes: [claude(ada.turn)] });
    try {
      // A branch of the project, ahead of what the checkout is on.
      git(repo, "checkout", "--quiet", "-b", "feature");
      writeFileSync(join(repo, "feature.txt"), "feature\n");
      git(repo, "add", ".");
      git(repo, "commit", "--quiet", "-m", "Feature");
      git(repo, "checkout", "--quiet", "main");

      const named = await task({ title: "Named", base: "feature" });
      const waiting = await task({
        title: "Waiting",
        dependsOn: [{ task: "#1" }],
      });
      const plain = await task({ title: "Plain" });
      for (const one of [named, waiting, plain]) {
        await page(world, one.id);
        await runIs(world, one.id, "completed");
      }
      expect(heldTask(world, named.id)!.workspace).toMatchObject({
        base: "feature",
      });
      expect(heldTask(world, waiting.id)!.workspace).toMatchObject({
        base: "setsuna/task-1",
      });
      expect(heldTask(world, plain.id)!.workspace).toMatchObject({
        base: null,
      });

      // Each worktree is where its base was when it was made.
      const at = (made: BoardTaskDetail) => runOf(world, made.id)!.workspace!;
      // The first began at `feature`, and committed once there.
      expect(
        git(at(named), "log", "--format=%s", "--reverse").split("\n"),
      ).toEqual(["First", "Feature", "On task"]);
      // The second began where the first was working, with what it had committed.
      expect(git(at(waiting), "rev-parse", "HEAD")).toBe(
        git(repo, "rev-parse", "setsuna/task-1"),
      );
      expect(git(at(plain), "rev-parse", "HEAD")).toBe(
        git(repo, "rev-parse", "main"),
      );
    } finally {
      await world.stop();
    }
  });

  it("is made by the git the host was given; one that cannot be run fails the run", async () => {
    const real = execFileSync("sh", ["-c", "command -v git"], {
      encoding: "utf8",
    }).trim();
    const dir = mkdtempSync(join(tmpdir(), "setsuna-git-"));
    try {
      // A git that writes down what it is asked, then is the machine's.
      const calls = join(dir, "calls");
      const noted = join(dir, "noted-git");
      writeFileSync(
        noted,
        `#!/bin/sh\nprintf '%s\\n' "$*" >> "${calls}"\nexec "${real}" "$@"\n`,
      );
      chmodSync(noted, 0o755);
      const ada = model(finishes("Done."));
      const notedWorld = await yard({
        runtimes: [claude(ada.turn)],
        git: noted,
      });
      try {
        const made = await notedWorld.task({ title: "Greet" });
        await page(notedWorld.world, made.id);
        const path = await runIs(notedWorld.world, made.id, "completed").then(
          (run) => run.workspace!,
        );
        const asked = readFileSync(calls, "utf8").trim().split("\n");
        expect(asked.at(-1)).toBe(
          `-C ${notedWorld.repo} worktree add -b setsuna/task-1 ${path}`,
        );
        // Asked before the worktree is, as the board chose where the task works. (The project
        // itself is asked of git first, when it is made.)
        expect(asked).toContain(`rev-parse --is-inside-work-tree`);
        expect(asked.indexOf(`rev-parse --is-inside-work-tree`)).toBeLessThan(
          asked.length - 1,
        );
      } finally {
        await notedWorld.world.stop();
      }

      // A git that is not there: the task is still made for a worktree (the machine could not be
      // asked), and the run fails, saying what it could not do.
      const far = model(finishes("Never said."));
      const noGit = await yard({
        runtimes: [claude(far.turn)],
        git: join(dir, "no-such-git"),
      });
      try {
        const made = await noGit.task({ title: "Greet" });
        await page(noGit.world, made.id);
        // Said as eta says it of a directory git cannot be asked about.
        expect(await runIs(noGit.world, made.id, "failed")).toMatchObject({
          error: `${noGit.repo} is not a git repository, so its tasks can only run in local mode`,
        });
        expect(far.told).toEqual([]);
        expect(heldTask(noGit.world, made.id)).toMatchObject({
          status: "todo",
          workspace: { mode: "worktree", path: null, branch: null },
        });
      } finally {
        await noGit.world.stop();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("runs a task of a project that is not a repository in the project's directory", async () => {
    const ada = model(finishes("Done in place."));
    const { world, repo, conversation, task } = await yard({
      runtimes: [claude(ada.turn)],
      isRepository: async () => false,
      plain: true,
    });
    try {
      const made = await task({ title: "Greet", description: "Say hello." });
      await page(world, made.id);
      const run = await runIs(world, made.id, "completed");
      expect(run.workspace).toBe(repo);
      expect(heldTask(world, made.id)!.workspace).toEqual({
        mode: "local",
        base: null,
        path: null,
        branch: null,
      });
      expect(ada.told).toHaveLength(1);
      expect(ada.told[0]!.cwd).toBe(repo);
      expect(ada.told[0]!.input).toBe(brief(made, conversation, repo, null));
      expect(existsSync(join(world.dataDir, "worktrees"))).toBe(false);
    } finally {
      await world.stop();
    }
  });
});

/* ---------------------------------------------------------------- stopping */

describe("stopping", () => {
  it("stops the run when the task is cancelled, done or archived", async () => {
    const ada = model(holds);
    const { world, task } = await yard({ runtimes: [claude(ada.turn)] });
    try {
      const cancelled = await task({ title: "Cancel me" });
      const away = await task({ title: "Put me away" });
      const done = await task({ title: "Finish me" });
      for (const one of [cancelled, away, done]) await page(world, one.id);
      await runIs(world, cancelled.id, "running");
      await runIs(world, away.id, "running");
      // The third waits for the machine, which the two before fill.
      await until(
        () => runOf(world, done.id)?.queueReason === "machine_full",
        "the third run to wait for the machine",
      );

      // Archiving under a run is refused unless the call says to stop it.
      await expect(
        world.call("tasks", "archive", { taskId: away.id }),
      ).rejects.toThrow(
        /#2 has a run that has not ended; archiving stops it \(stopRuns\)/,
      );
      expect(heldTask(world, away.id)!.archivedAt ?? null).toBe(null);
      await world.call("tasks", "archive", {
        taskId: away.id,
        stopRuns: true,
      });
      expect(await runIs(world, away.id, "interrupted")).toMatchObject({
        error: "The task is archived.",
      });

      await world.call("tasks", "update", {
        taskId: cancelled.id,
        status: "cancelled",
      });
      expect(await runIs(world, cancelled.id, "interrupted")).toMatchObject({
        error: "The task is cancelled.",
      });
      expect(await taskIs(world, cancelled.id, "cancelled")).toMatchObject({
        runStatus: "interrupted",
      });

      // With the machine to itself again, the third runs; done stops a run too.
      await runIs(world, done.id, "running");
      await world.call("tasks", "update", { taskId: done.id, status: "done" });
      expect(await runIs(world, done.id, "interrupted")).toMatchObject({
        error: "The task is done.",
      });
      expect(tasksTold(ada)).toEqual([1, 2, 3]);
    } finally {
      await world.stop();
    }
  });

  it("fails the runs of an agent that is deleted, saying why", async () => {
    const ada = model(holds);
    const { world, agent, task } = await yard({
      runtimes: [claude(ada.turn)],
    });
    try {
      const made = await task({ title: "Greet" });
      await page(world, made.id);
      const run = await runIs(world, made.id, "running");
      await world.call("agents", "delete", { agentId: agent.id });
      expect(await runIs(world, made.id, "failed")).toMatchObject({
        id: run.id,
        error: "Agent Ada was deleted.",
      });
      expect(logOf(world, made.id)).toContainEqual(
        expect.objectContaining({
          kind: "run_failed",
          runId: run.id,
          body: "Agent Ada was deleted.",
        }),
      );
    } finally {
      await world.stop();
    }
  });
});

/* ---------------------------------------------------------------- the host's tools */

describe("the host's tools", () => {
  it("serve the executor the board itself, and a conversation's session none", async () => {
    const said: { name: string; text: string; refused: boolean }[] = [];
    let listed: string[] = [];
    const ada = model(async (turn, tools) => {
      // The conversation's turn, at the end: a session of the group's has no host tools.
      if (tools === undefined) {
        turn.say(`Hello.${turn.options.mcpServers === undefined ? "" : "?"}`);
        return;
      }
      listed = await tools.names();
      const call = async (name: string, args: Record<string, unknown>) => {
        const reply = await tools.call(name, args);
        said.push({ name, ...reply });
        return reply;
      };
      await call("get_task", { task: "#1" });
      await call("update_task", { status: "blocked" });
      await call("update_task", { status: "in_progress" });
      await call("update_task", { status: "done" });
      await call("update_task", { status: "in_review" });
      await call("comment_task", { body: "Half way." });
      await call("finish_task", {});
      await call("finish_task", {
        summary: "Not mine to say.",
        status: "done",
      });
      await call("finish_task", { summary: "Done." });
      await call("finish_task", { summary: "Again." });
      turn.say("Done.");
    });
    const { world, agent, project, conversation, task } = await yard({
      runtimes: [claude(ada.turn)],
    });
    try {
      const made = await task({
        title: "Greet",
        description: "Say hello in hello.txt.",
      });
      await page(world, made.id);
      await runIs(world, made.id, "completed");
      const path = join(world.dataDir, "worktrees", project.id, "task-1");

      expect(listed).toEqual([
        "comment_task",
        "finish_task",
        "get_task",
        "update_task",
      ]);
      expect(said.slice(1)).toEqual([
        {
          name: "update_task",
          text: '#1 is now [blocked] "Greet".',
          refused: false,
        },
        {
          name: "update_task",
          text: '#1 is now [in_progress] "Greet".',
          refused: false,
        },
        {
          name: "update_task",
          text: "moving the task to done is for the user to decide",
          refused: true,
        },
        {
          name: "update_task",
          text: "use finish_task to move the task to review",
          refused: true,
        },
        { name: "comment_task", text: "Commented on #1.", refused: false },
        {
          name: "finish_task",
          text: "finish_task needs a summary",
          refused: true,
        },
        {
          name: "finish_task",
          text: 'finish_task status is in_review or blocked, not "done"',
          refused: true,
        },
        {
          name: "finish_task",
          text: "Task #1 is now [in_review] and your summary is posted.",
          refused: false,
        },
        {
          name: "finish_task",
          text: "this run has already finished the task",
          refused: true,
        },
      ]);
      // What the reading tool says of a task being worked on.
      expect(said[0]!.refused).toBe(false);
      expect(
        said[0]!.text.replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g, "<when>"),
      ).toBe(
        [
          "#1 [in_progress] Greet — run running, created by the user, assigned to Ada",
          `Works in a git worktree at ${path} on branch setsuna/task-1.`,
          "",
          "Say hello in hello.txt.",
          "",
          "Runs:",
          "<when> running",
          "",
          "Timeline:",
          "<when> [created] the user",
          "<when> [run_queued] the system",
          "<when> [status] the system: todo -> in_progress",
          "<when> [run_started] the system",
        ].join("\n"),
      );

      // The board has what the tools did: one run, and the task where the report put it.
      expect(runsOf(world, made.id)).toHaveLength(1);
      expect(await taskIs(world, made.id, "in_review")).toMatchObject({
        runStatus: "completed",
      });
      expect(
        logOf(world, made.id)
          .filter((entry) => entry.kind === "comment")
          .map((entry) => [entry.body, entry.actor.kind]),
      ).toEqual([
        ["Half way.", "agent"],
        ["Done.", "agent"],
      ]);
      expect(
        logOf(world, made.id)
          .filter((entry) => entry.kind === "status")
          .map((entry) => entry.data),
      ).toEqual([
        { from: "todo", to: "in_progress" },
        { from: "in_progress", to: "blocked" },
        { from: "blocked", to: "in_progress" },
        { from: "in_progress", to: "in_review" },
      ]);

      // The same agent, in the conversation: no host tools there.
      const { replies } = await world.send({
        conversationId: conversation.id,
        text: "Hello there.",
      });
      const reply = await world.settled(
        conversation.id,
        replies[0]!.id,
        "done",
      );
      expect(reply.text).toBe("Hello.");
      expect(ada.told.at(-1)).toMatchObject({
        input: expect.stringContaining("Hello there."),
        served: false,
      });
      expect(world.timeline(conversation.id).at(-1)!.text).toBe("Hello.");
    } finally {
      await world.stop();
    }
  });

  it("wake an agent the user mentions in a session of its own, and carry its answer to the executor", async () => {
    const ada = model(async (turn, tools) => {
      turn.say("Working.");
      await see(
        turn,
        () => turn.steered.some((words) => words.includes("from Grace")),
        "Grace's answer to reach the executor",
      );
      await finishes("Done, with Grace's note.")(turn, tools);
    });
    let listed: string[] = [];
    const grace = model(async (turn, tools) => {
      const host = served(tools);
      listed = await host.names();
      turn.say(
        (await host.call("comment_task", { body: "In Spanish too." })).text,
      );
    });
    const { world, agent, others, task } = await yard({
      runtimes: [claude(ada.turn), codex(grace.turn)],
      others: [{ name: "Grace", runtime: "codex" }],
    });
    try {
      const mention = others[0]!;
      const made = await task({ title: "Greet", description: "Say hello." });
      await page(world, made.id);
      const run = await runIs(world, made.id, "running");
      await turnUnderWay(world, run.sessionId!);

      await world.call("tasks", "comment", {
        taskId: made.id,
        body: "Grace, anything to add?",
        mentions: [mention.id],
      });
      // A run of Grace's own, in a session of its own, in the same worktree.
      const answer = await runIs(world, made.id, "completed", 1);
      expect(answer).toMatchObject({
        agentId: mention.id,
        continuesRunId: null,
        workspace: run.workspace,
      });
      expect(answer.sessionId).not.toBe(run.sessionId);
      expect(listed).toEqual(["comment_task", "get_task"]);
      expect(grace.told).toHaveLength(1);
      expect(grace.told[0]).toMatchObject({ cwd: run.workspace, served: true });
      expect(grace.told[0]!.input).toBe(
        `${mentioned(made, "Grace", "Ada", run.workspace!, "setsuna/task-1", "Say hello.")}\n\n${commentFrom("the user", 1, "Grace, anything to add?")}`,
      );
      expect(logOf(world, made.id)).toContainEqual(
        expect.objectContaining({
          kind: "comment",
          body: "In Spanish too.",
          actor: { kind: "agent", agentId: mention.id },
        }),
      );

      // The executor heard it in its turn; the task stays the executor's to move.
      await runIs(world, made.id, "completed", 0);
      // A run that is working reads all that is said on the task, and carries on.
      expect(ada.told[0]!.steered).toEqual([
        commentFrom("the user", 1, "Grace, anything to add?"),
        commentFrom("Grace", 1, "In Spanish too."),
      ]);
      expect(await taskIs(world, made.id, "in_review")).toMatchObject({
        runStatus: "completed",
      });
      expect(agent.id).not.toBe(mention.id);
    } finally {
      await world.stop();
    }
  });

  it("wakes the agent that made a task to look at the result, when the board is set to react to results", async () => {
    const ada = model(finishes("All said."));
    const grace = model(async (turn, tools) => {
      turn.say(
        (await served(tools).call("comment_task", { body: "Looks right." }))
          .text,
      );
    });
    const { world, agent, others, conversation, task } = await yard({
      runtimes: [claude(ada.turn), codex(grace.turn)],
      others: [{ name: "Grace", runtime: "codex" }],
    });
    try {
      const maker = others[0]!;
      // A task an agent made. Nothing here makes one (the board takes a task from the user only;
      // an agent's tools in a conversation are a later step), so the row is made as the user's and
      // then said to be the maker's, as such a tool's row would read.
      const agentMade = await task({
        title: "Greet",
        description: "Say hello.",
      });
      madeBy(world, agentMade, maker);

      // Off, as the board is until the user says: the result is posted, and nobody is woken.
      await page(world, agentMade.id);
      await runIs(world, agentMade.id, "completed");
      expect(runsOf(world, agentMade.id)).toHaveLength(1);
      expect(grace.told).toEqual([]);

      // On: the maker is woken in a lane of its own, and told to follow the result up.
      await world.call("tasks", "setSettings", { reactToResults: true });
      const again = await task({ title: "Wave", description: "Wave goodbye." });
      madeBy(world, again, maker);
      await page(world, again.id);
      const run = await runIs(world, again.id, "completed", 0);
      const review = await runIs(world, again.id, "completed", 1);
      expect(review.agentId).toBe(maker.id);
      expect(review.sessionId).not.toBe(run.sessionId);
      expect(grace.told).toHaveLength(1);
      expect(grace.told[0]!.input).toBe(
        `${mentioned(again, "Grace", "Ada", run.workspace!, "setsuna/task-2", "Wave goodbye.")}\n\nThis is not a comment from the user. Ada finished its work on task #2, "Wave", and you made the task, so the result comes to you first. The user is often away: follow it up yourself.\n\n## Result (status: in review)\n\nAll said.\n\n## What to do\n\n- Read the work (get_task shows the task and its timeline) and check it against what the task asked.\n- If it is good, say so in the thread; mark the task done if you may.\n- If it is not, comment on the task what is missing: that carries the executor on.\n- Tell the user only what needs their decision.`,
      );
      expect(logOf(world, again.id)).toContainEqual(
        expect.objectContaining({
          kind: "comment",
          body: "Looks right.",
          actor: { kind: "agent", agentId: maker.id },
        }),
      );
    } finally {
      await world.stop();
    }
  });
});
