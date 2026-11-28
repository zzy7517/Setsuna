/*
 * The product on the wire: what a client lifted from eta can ask for and watch.
 *
 * The lists (`agents`, `machines`, `projects`, `conversations`, and the task board as `tasks`)
 * are sent to a client with its `hello`, and every conversation, session and task is a target of
 * its own. A module registers what its target can be asked to do and what it shows, and says when
 * its state moved; which sections really changed, and when they go out, is the pipe's (`pipe/`).
 *
 * The vocabulary is the clients' (`@eta/client-contracts`): every action here is one the client
 * already calls. What this host does not have, it does not register, and the client leaves the
 * place for it empty: plugins, routines, Captain, providers, and everything of eta's own agent
 * loop. The task board is here (`tasks/`): read and moved by hand, and its tasks are run
 * (`tasks/runner.ts`) in sessions of their own, which this file opens the host's tools for.
 */
import type {
  AgentFields,
  MachineView,
  ProjectView,
  ThinkingLevel,
} from "@eta/client-contracts";
import { isThinkingLevel } from "@eta/client-contracts";
import { basename } from "node:path";
import { Agents, type AgentSnapshot } from "./agents";
import type { Args } from "./wire";
import { type Engine, Engine as EngineClass } from "./conversations/engine";
import { RESTART_TEXT } from "./conversations/store";
import { Views } from "./conversations/views";
import type { MachineRecord } from "./machines";
import { Places } from "./places";
import type { Projects } from "./projects";
import type { Runtimes } from "./runtimes";
import type { SessionRecord, Sessions, TaskToolServer } from "./sessions";
import { Settings } from "./settings";
import type { Store } from "./store";
import { Tasks } from "./tasks";
import { op, publish, Refusal } from "./wire";
import type { Wire } from "./pipe/wire-service";

/**
 * Where the sessions get the host's tools for a task's session (`sessions/index.ts`): the task
 * board serves them (`tasks/tools.ts`). The board is made by `registerProduct`, which is made with
 * the sessions, so the sessions ask here and the board answers from when it is there.
 */
export interface TaskToolsHook {
  serve(agentId: string, taskId: string): Promise<TaskToolServer | undefined>;
}

export interface ProductDeps {
  store: Store;
  wire: Wire;
  agents: Agents;
  projects: Projects;
  sessions: Sessions;
  runtimes: Runtimes;
  primary: MachineRecord;
  primaryView: MachineView;
  warn: (message: string) => void;
  home: string;
  os: string;
  /** The git program clones and the task board's question run; a test hands in a scripted one. */
  git?: string;
  /** Whether a directory is inside a git work tree; a test answers for the machine. */
  isRepository?: ((path: string) => Promise<boolean>) | undefined;
  /** The task board's archiver: `false` leaves its hourly look off, `now` is the time it reads. */
  timer?: boolean | undefined;
  now?: (() => number) | undefined;
  /** The host's data directory: where the task board keeps its worktrees. */
  dataDir: string;
  /** False leaves tasks where they are: the board alone, for a test of it. */
  taskRuns?: boolean | undefined;
  taskTools: TaskToolsHook;
}

export interface Product {
  engine: Engine;
  views: Views;
  places: Places;
  /** The task board: what a client reads and moves by hand, and what runs its tasks. */
  tasks: Tasks;
  /** End the replies a process that went away left in flight, and say so where they were. */
  recover(): void;
  dispose(): void;
}

/** What an agent form sends, read with what cannot be had refused. `whole` is a create. */
function agentFields(args: Args, whole: boolean): Partial<AgentFields> {
  // An absent name on a create is refused as a blank one, with a code a page can show.
  const name = whole
    ? (args.optionalString("name") ?? "")
    : args.optionalString("name");
  const instructions = args.optionalString("instructions");
  const persona = args.optionalString("persona");
  const runtime = args.optionalString("runtime");
  const model = args.nullableString("model");
  const level = args.nullableString("thinkingLevel");
  const machineId = args.nullableString("machineId");
  const plugins = args.strings("plugins");
  if (level !== undefined && level !== null && !isThinkingLevel(level))
    throw new Refusal("unknown_level", `${level} is not a thinking level`, {
      level,
    });
  return {
    ...(name === undefined ? {} : { name }),
    ...(instructions === undefined ? {} : { instructions }),
    ...(persona === undefined ? {} : { persona }),
    ...(runtime === undefined
      ? {}
      : { runtime: runtime as AgentFields["runtime"] }),
    ...(model === undefined ? {} : { model }),
    ...(level === undefined
      ? {}
      : { thinkingLevel: level as ThinkingLevel | null }),
    ...(machineId === undefined ? {} : { machineId }),
    ...(plugins.length === 0 ? {} : { plugins }),
  };
}

export function registerProduct(deps: ProductDeps): Product {
  const { store, wire, agents, projects, sessions, runtimes, primary } = deps;
  const agentOf = (agentId: string): AgentSnapshot | undefined =>
    agents.get(agentId);

  /**
   * A conversation's lists or timelines moved because someone just did something (a message, a
   * stop, a reply that began or ended): the frames go now. What a runtime streams is not this:
   * a session's own state is paced (`sessions`), token by token.
   */
  const moved = (conversationIds: readonly string[]): void => {
    wire.pushNow("conversations");
    wire.pushNow("agents");
    for (const id of conversationIds) wire.pushNow(`conversations.${id}`);
  };
  const listsMoved = (): void => {
    wire.pushNow("agents");
    wire.pushNow("projects");
    wire.pushNow("conversations");
  };

  const engine = new EngineClass({
    store,
    agents,
    projects,
    sessions,
    warn: deps.warn,
    label: (id) => runtimes.label(id),
    changed: moved,
  });
  const views = new Views({
    conversations: engine.conversations,
    timeline: engine.timeline,
  });
  const places = new Places({
    store,
    wire,
    projects,
    machineId: primary.id,
    home: deps.home,
    os: deps.os,
    warn: deps.warn,
    ...(deps.git === undefined ? {} : { git: deps.git }),
  });

  const tasks = new Tasks({
    store,
    wire,
    agents,
    projects,
    conversations: engine.conversations,
    settings: new Settings(store),
    sessions,
    runtimes,
    primary,
    warn: deps.warn,
    ...(deps.git === undefined ? {} : { git: deps.git }),
    ...(deps.isRepository === undefined
      ? {}
      : { isRepository: deps.isRepository }),
    ...(deps.timer === undefined ? {} : { timer: deps.timer }),
    ...(deps.now === undefined ? {} : { now: deps.now }),
    ...(deps.taskRuns === undefined ? {} : { runs: deps.taskRuns }),
    dataDir: deps.dataDir,
    // A run's result goes where the task came from, in the executor's name (`tasks/runner.ts`).
    post: (input) => {
      const row = engine.timeline.append({
        conversationId: input.conversationId,
        kind: "message",
        author: "agent",
        agentId: input.agentId,
        text: input.text,
        data: { event: "task_result", taskId: input.taskId },
      });
      moved([row.conversationId]);
    },
  });
  // Before a task can run: a run's session is opened with these.
  deps.taskTools.serve = (agentId, taskId) => tasks.serveTools(agentId, taskId);

  const agentViews = () => {
    const statuses = agents.statuses();
    return agents
      .list()
      .map((agent) => agents.view(agent, statuses.get(agent.id) ?? "idle"));
  };
  const conversationNow = (id: string) =>
    views.summary(engine.conversations.require(id));

  /* ---------------------------------------------------------------- targets */

  const offs: (() => void)[] = [];
  offs.push(
    publish(wire, "agents", { list: agentViews }, { eager: true }),
    publish(
      wire,
      "machines",
      { list: () => [deps.primaryView], installs: () => [] },
      { eager: true },
    ),
    publish(
      wire,
      "projects",
      { list: () => projects.list().map((project) => projects.view(project)) },
      { eager: true },
    ),
    publish(
      wire,
      "conversations",
      { list: () => views.summaries() },
      { eager: true },
    ),
  );

  /** A conversation is a target of its own, from startup or from its creation. */
  const shown = new Map<string, () => void>();
  const showConversation = (id: string): void => {
    if (shown.has(id)) return;
    shown.set(
      id,
      publish(wire, `conversations.${id}`, {
        info: () => {
          const conversation = engine.conversations.get(id);
          return conversation === undefined ? null : views.info(conversation);
        },
        members: () => views.membersOf(id),
        timeline: () => views.timeline(id),
      }),
    );
  };
  for (const conversation of engine.conversations.list())
    showConversation(conversation.id);
  sessions.showAll();

  /* ---------------------------------------------------------------- agents */

  offs.push(
    op(wire, "agents", "create", (args) => {
      const agent = agents.create(agentFields(args, true) as AgentFields);
      listsMoved();
      return { agent };
    }),
    op(wire, "agents", "update", async (args) => {
      const agentId = args.string("agentId");
      const before = agents.require(agentId);
      const fields = agentFields(args, false);
      const avatarSeed = args.optionalString("avatarSeed");
      // What changes how the agent answers waits for the answers under way.
      const answering =
        fields.runtime !== undefined ||
        fields.model !== undefined ||
        fields.thinkingLevel !== undefined ||
        fields.instructions !== undefined;
      const status = agents.statuses().get(agentId) ?? "idle";
      if (answering && status !== "idle")
        throw new Refusal(
          "busy",
          "the agent is answering; stop its replies first",
          {
            agentId,
            status,
          },
        );
      const after = agents.update(agentId, fields, avatarSeed);
      if (after.runtime !== before.runtime) sessions.retireAgent(agentId);
      else if (
        after.model !== before.model ||
        after.thinkingLevel !== before.thinkingLevel
      )
        await sessions.remodel(
          agentId,
          after.model === null
            ? null
            : after.model.slice(after.runtime.length + 1),
        );
      listsMoved();
      return {
        agent: agents.view(
          agents.require(agentId),
          agents.statuses().get(agentId) ?? "idle",
        ),
      };
    }),
    op(wire, "agents", "delete", async (args) => {
      const agentId = args.string("agentId");
      const agent = agents.require(agentId);
      // What it has in flight is stopped and has ended before it goes: no reply is written for an
      // agent that is not there, and no run of a task outlives its agent.
      tasks.stopAgent(agentId, `Agent ${agent.name} was deleted.`);
      engine.stopAgent(agentId);
      await sessions.releaseAgent(agentId);
      await engine.drained(agentId);
      agents.delete(agentId);
      listsMoved();
      wire.pushNow("places");
      return { agentId };
    }),
    op(
      wire,
      "agents",
      "runtimes",
      async (args) => ({
        runtimes: await runtimes.infos(args.optionalBoolean("fresh") === true),
      }),
      { unordered: true },
    ),
  );

  /* ---------------------------------------------------------------- projects */

  offs.push(
    op(wire, "projects", "create", async (args) => {
      const machineId = args.nullableString("machineId") ?? primary.id;
      if (machineId !== primary.id)
        throw new Refusal("unknown_machine", "this host has one machine", {
          machineId,
        });
      const path = await places.directory(args.string("path"));
      const { record, existed } = projects.ensure({
        machineId: primary.id,
        path,
        name: args.optionalString("name")?.trim() || basename(path),
      });
      // A project is a place that was used: the list of recent places shows it.
      listsMoved();
      wire.pushNow("places");
      return { project: projects.view(record) as ProjectView, existed };
    }),
    op(wire, "projects", "update", (args) => {
      const project = projects.update(args.string("projectId"), {
        name: args.optionalString("name"),
        archived: args.optionalBoolean("archived"),
      });
      listsMoved();
      wire.pushNow("places");
      return { project: projects.view(project) };
    }),
    op(
      wire,
      "projects",
      "files",
      (args) => {
        const record = projects.require(args.string("projectId"));
        return projects.files(record, args.optionalInteger("limit"));
      },
      { unordered: true },
    ),
  );

  /* ---------------------------------------------------------------- conversations */

  offs.push(
    op(wire, "conversations", "create", (args) => {
      const project = projects.require(args.string("projectId"));
      const record = engine.conversations.create(
        {
          projectId: project.id,
          agentIds: args.strings("agentIds"),
          stewardId: args.nullableString("stewardId"),
          name: args.optionalString("name"),
        },
        { project, agentOf },
      );
      showConversation(record.id);
      listsMoved();
      return { conversation: views.summary(record) };
    }),
    op(wire, "conversations", "update", (args) => {
      const id = args.string("conversationId");
      const record = engine.conversations.update(id, {
        name: args.optionalString("name"),
        goal: args.optionalString("goal"),
        decided: args.optionalString("decided"),
        archived: args.optionalBoolean("archived"),
      });
      moved([id]);
      return { conversation: views.summary(record) };
    }),
    op(wire, "conversations", "invite", (args) => {
      const id = args.string("conversationId");
      const one = args.optionalString("agentId");
      const project = projects.require(
        engine.conversations.require(id).projectId,
      );
      engine.conversations.invite(
        id,
        one === undefined ? args.strings("agentIds") : [one],
        { project, agentOf },
      );
      moved([id]);
      return { conversation: conversationNow(id) };
    }),
    op(wire, "conversations", "remove", async (args) => {
      const id = args.string("conversationId");
      await engine.part(id, args.string("agentId"));
      moved([id]);
      return { conversation: conversationNow(id) };
    }),
    op(wire, "conversations", "setSteward", (args) => {
      const id = args.string("conversationId");
      engine.conversations.setSteward(
        id,
        args.nullableString("agentId") ?? null,
      );
      moved([id]);
      return { conversation: conversationNow(id) };
    }),
    op(wire, "conversations", "send", async (args) => {
      const mode = args.optionalString("mode");
      if (mode !== undefined && mode !== "queue" && mode !== "steer")
        throw new Refusal("unknown_mode", `${mode} is not a way to send`, {
          mode,
        });
      const blocks = args.raw("blocks");
      return await engine.send({
        conversationId: args.string("conversationId"),
        text: (args.optionalString("text") ?? "").trim(),
        mentions: args.strings("mentions"),
        ...(mode === undefined ? {} : { mode }),
        clientId: args.optionalString("clientId"),
        blocks: Array.isArray(blocks)
          ? (blocks as [number, number][])
          : undefined,
        attachments: args.strings("attachments"),
      });
    }),
    // Nothing is ever held back from a timeline here (see the engine's `send`), so there is
    // nothing to take back; the client asks only about a row it is told is held.
    op(wire, "conversations", "recall", (args) => ({
      conversationId: args.string("conversationId"),
      recalled: false,
    })),
    op(wire, "conversations", "stop", (args) => ({
      stopped: engine.stop(
        args.string("conversationId"),
        args.optionalString("messageId"),
      ),
    })),
    // Every member starts over with an empty context: a new session on its runtime at its next wake.
    op(wire, "conversations", "resetContext", async (args) => ({
      cleared: await engine.resetContext(args.string("conversationId")),
    })),
    op(wire, "conversations", "read", (args) => {
      const id = args.string("conversationId");
      engine.conversations.require(id);
      engine.conversations.markRead(id, args.optionalInteger("seq") ?? 0);
      wire.pushNow("conversations");
      wire.pushNow(`conversations.${id}`);
      return { conversation: conversationNow(id) };
    }),
    op(
      wire,
      "conversations",
      "history",
      (args) => {
        const id = args.string("conversationId");
        engine.conversations.require(id);
        const size = Math.min(
          Math.max(args.optionalInteger("limit") ?? 100, 1),
          500,
        );
        const page = engine.timeline.page(
          id,
          args.optionalInteger("beforeSeq"),
          size,
        );
        return {
          conversationId: id,
          messages: page.messages,
          hasMore: page.hasMore,
        };
      },
      { unordered: true },
    ),
  );

  /* ---------------------------------------------------------------- sessions */

  const sessionOf = (args: Args): SessionRecord =>
    sessions.require(args.string("session"));
  offs.push(
    op(wire, "sessions", "resync", (args) => {
      const record = sessionOf(args);
      wire.pushNow(`sessions.${record.id}`);
      return { session: record.id };
    }),
    op(
      wire,
      "sessions",
      "history",
      (args) =>
        sessions.history(
          sessionOf(args),
          args.optionalInteger("beforeSeq"),
          args.optionalInteger("limit"),
        ),
      { unordered: true },
    ),
    op(
      wire,
      "sessions",
      "image",
      (args) => {
        const image = sessions.image(
          sessionOf(args),
          args.string("entryId"),
          args.optionalInteger("index") ?? -1,
        );
        if (image === undefined)
          throw new Refusal(
            "not_found",
            "there is no such picture in that message",
          );
        return image;
      },
      { unordered: true },
    ),
  );

  offs.push(places.register(), tasks.register());

  return {
    engine,
    views,
    places,
    tasks,
    recover(): void {
      const touched = engine.timeline.failInterrupted(RESTART_TEXT);
      if (touched.length > 0) moved(touched);
    },
    dispose(): void {
      for (const off of offs.reverse()) off();
    },
  };
}
