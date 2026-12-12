/*
 * A direct chat: a slash command reaches the runtime as itself, switching agents hands the new
 * one every message, and a runtime that can ask the person does so through `userQuestions`.
 */
import type {
  Event,
  PromptOptions,
  Runtime,
  Session,
  SessionOptions,
  UserQuestionAnswer,
} from "@botiverse/oar";
import { scriptedRuntime } from "@botiverse/oar/testing";
import type { InteractionView } from "@eta/client-contracts";
import { describe, expect, it } from "vitest";
import {
  bareCompact,
  runtimeSlash,
  slashCatalog,
} from "../src/conversations/slash";
import { disallowedToolsFor } from "../src/sessions";
import {
  registryOf,
  runtimeOf,
  section,
  until,
  type Turn,
  World,
} from "./world";

describe("a slash command", () => {
  it("is the runtime's when it is one line, and the host's when it is /clear or /new", () => {
    expect(runtimeSlash("/compact")).toBe("/compact");
    expect(runtimeSlash("  /review the diff  ")).toBe("/review the diff");
    expect(runtimeSlash("/clear")).toBeUndefined();
    expect(runtimeSlash("/NEW")).toBeUndefined();
    expect(runtimeSlash("/clear the cache")).toBeUndefined();
    expect(runtimeSlash("/compact\nmore")).toBeUndefined();
    expect(runtimeSlash("hello")).toBeUndefined();
    expect(bareCompact("/Compact")).toBe(true);
    expect(bareCompact("/compact now")).toBe(false);
  });

  it("lists a command once, and a skill only when a person can run it", () => {
    expect(
      slashCatalog(
        [{ name: "compact", description: "Shrink", argumentHint: "[n]" }],
        [
          { name: "compact", description: "other" },
          { name: "hidden", userInvocable: false },
          { name: "ship", description: "Ship it", userInvocable: true },
          { name: "maybe" },
        ],
      ),
    ).toEqual([
      { name: "compact", description: "Shrink", argumentHint: "[n]" },
      { name: "ship", description: "Ship it" },
      { name: "maybe" },
    ]);
  });

  it("keeps Claude's question tool only when the host will answer it", () => {
    expect(disallowedToolsFor("claude", {}, true)).toBeUndefined();
    expect(
      disallowedToolsFor("claude", { userQuestions: "no host channel" }, true),
    ).toEqual(["AskUserQuestion"]);
    expect(disallowedToolsFor("claude", {})).toEqual(["AskUserQuestion"]);
    expect(disallowedToolsFor("codex", {}, true)).toBeUndefined();
  });
});

/** A scripted Claude that records each open, and can pretend to compact. */
function claude(options: { turn: Turn; compact?: () => void }): {
  runtime: Runtime;
  opened: SessionOptions[];
} {
  const opened: SessionOptions[] = [];
  const inner = scriptedRuntime({
    id: "claude",
    brand: { name: "Claude Code", icon: null },
    turn: options.turn,
  });
  const { fork: _fork, ...refused } = inner.refusedSessionOptions ?? {};
  const compact = (async () => {
    options.compact?.();
    return { kind: "completed", request: { seq: 0 }, frame: { seq: 0 } };
  }) as unknown as NonNullable<Session["compact"]>;
  const runtime: Runtime = {
    ...inner,
    refusedSessionOptions: refused,
    session: async (installation, sessionOptions, context) => {
      opened.push(sessionOptions);
      const built =
        sessionOptions.fork === undefined
          ? sessionOptions
          : { ...sessionOptions, fork: undefined, resume: undefined };
      const session = await inner.session(installation, built, context);
      if (options.compact === undefined) return session;
      return new Proxy(session, {
        get(target, prop, receiver) {
          if (prop === "compact") return compact;
          const value = Reflect.get(target, prop, receiver);
          return typeof value === "function"
            ? (value as (...args: unknown[]) => unknown).bind(target)
            : value;
        },
      });
    },
  };
  return { runtime, opened };
}

describe("a direct chat", () => {
  it("sends a slash command unchanged, and does not steer it into the running turn", async () => {
    const inputs: string[] = [];
    const steered: string[][] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { runtime, opened } = claude({
      turn: async (turn) => {
        inputs.push(turn.input);
        if (inputs.length === 1) {
          turn.say("working");
          await gate;
        }
        steered.push([...turn.steered]);
        turn.say("done");
      },
    });
    const world = await World.start({ runtimes: registryOf(runtime) });
    try {
      const { conversation } = await world.chat();
      const first = await world.send({
        conversationId: conversation.id,
        text: "hello",
      });
      await world.settled(conversation.id, first.replies[0]!.id, "working");
      const compact = await world.send({
        conversationId: conversation.id,
        text: "/compact",
      });
      expect(compact.replies).toHaveLength(1);
      release();
      await world.settled(conversation.id, first.replies[0]!.id, "done");
      await world.settled(conversation.id, compact.replies[0]!.id, "done");
      expect(inputs[0]).toContain("hello");
      expect(inputs[1]).toBe("/compact");
      expect(steered[0]).toEqual([]);

      const review = await world.send({
        conversationId: conversation.id,
        text: "/review the diff",
      });
      await world.settled(conversation.id, review.replies[0]!.id, "done");
      expect(inputs[2]).toBe("/review the diff");

      // /clear that reaches the host is a message: the client is what turns it into a new session.
      const cleared = await world.send({
        conversationId: conversation.id,
        text: "/clear",
      });
      await world.settled(conversation.id, cleared.replies[0]!.id, "done");
      expect(inputs[3]).toContain("the user says:");
      expect(inputs[3]).toContain("/clear");
      expect(inputs[3]).not.toBe("/clear");
      // This runtime refuses host questions, so the tool stays off and the option is not sent.
      expect(opened[0]?.userQuestions).toBeUndefined();
      expect(opened[0]?.disallowedTools).toEqual(["AskUserQuestion"]);
    } finally {
      await world.stop();
    }
  });

  it("compacts through the runtime's own compact when it has one", async () => {
    let compacts = 0;
    const inputs: string[] = [];
    const { runtime } = claude({
      compact: () => {
        compacts += 1;
      },
      turn: (turn) => {
        inputs.push(turn.input);
        turn.say("ok");
      },
    });
    const world = await World.start({ runtimes: registryOf(runtime) });
    try {
      const { conversation } = await world.chat();
      const first = await world.send({
        conversationId: conversation.id,
        text: "hello",
      });
      await world.settled(conversation.id, first.replies[0]!.id, "done");
      const compact = await world.send({
        conversationId: conversation.id,
        text: "/compact",
      });
      await world.settled(conversation.id, compact.replies[0]!.id, "done");
      expect(compacts).toBe(1);
      expect(inputs).toEqual([expect.stringContaining("hello")]);
    } finally {
      await world.stop();
    }
  });

  it("gives the new agent every message when the seat changes", async () => {
    const inputs: string[] = [];
    const long = "x".repeat(2_500);
    const { runtime } = claude({
      turn: (turn) => {
        inputs.push(turn.input);
        turn.say("ok");
      },
    });
    const world = await World.start({ runtimes: registryOf(runtime) });
    try {
      const { conversation } = await world.chat("Ada");
      const bob = await world.agent("Bob");
      const first = await world.send({
        conversationId: conversation.id,
        text: long,
      });
      await world.settled(conversation.id, first.replies[0]!.id, "done");
      await world.call("conversations", "setSteward", {
        conversationId: conversation.id,
        agentId: bob.id,
      });
      const second = await world.send({
        conversationId: conversation.id,
        text: "Continue with Bob",
      });
      await world.settled(conversation.id, second.replies[0]!.id, "done");
      expect(inputs[1]).toContain(long);
      expect(inputs[1]).toContain("ok");
      expect(inputs[1]).toContain("Continue with Bob");
      expect(inputs[1]).not.toContain("earlier messages left out");
    } finally {
      await world.stop();
    }
  });

  it("lets the person answer a question the runtime asks", async () => {
    let heard: UserQuestionAnswer | undefined;
    const { runtime, opened } = questioning({
      ask: (answer) => {
        heard = answer;
      },
    });
    const world = await World.start({ runtimes: registryOf(runtime) });
    try {
      await world.follow("inbox");
      const { conversation } = await world.chat();
      const sent = await world.send({
        conversationId: conversation.id,
        text: "look at this",
      });
      const reply = sent.replies[0]!;
      const waiting = await world.settled(
        conversation.id,
        reply.id,
        "waiting_for_input",
      );
      expect(waiting.data.ask).toMatchObject({
        requestId: "q-1",
        questions: [{ id: "Ship it?", question: "Ship it?", header: "Ship" }],
      });
      expect(opened[0]?.userQuestions).toBe("host");
      expect(opened[0]?.disallowedTools).toBeUndefined();
      const listed =
        section<InteractionView[]>(world.client, "inbox", "list") ?? [];
      expect(listed.some((item) => item.replyId === reply.id)).toBe(true);

      await world.call("conversations", "answerAsk", {
        conversationId: conversation.id,
        messageId: reply.id,
        requestId: "q-1",
        answer: {
          kind: "answered",
          answers: { "Ship it?": { selected: ["Yes"] } },
        },
      });
      const done = await world.settled(conversation.id, reply.id, "done");
      expect(done.text).toContain("heard");
      expect(done.data.ask).toBeUndefined();
      expect(heard).toEqual({
        kind: "answered",
        answers: { "Ship it?": { selected: ["Yes"] } },
      });
    } finally {
      await world.stop();
    }
  });

  it("does not hand a group's session the host's questions", async () => {
    const { runtime, opened } = questioning({ ask: () => undefined });
    const world = await World.start({ runtimes: registryOf(runtime) });
    try {
      const ada = await world.agent("Ada");
      const bob = await world.agent("Bob");
      const project = await world.project();
      const conversation = await world.conversation(project.project.id, [
        ada.id,
        bob.id,
      ]);
      const sent = await world.send({
        conversationId: conversation.id,
        text: "hello",
        mentions: [ada.id],
      });
      await world.settled(conversation.id, sent.replies[0]!.id, "done");
      expect(opened[0]?.userQuestions).toBeUndefined();
      expect(opened[0]?.disallowedTools).toEqual(["AskUserQuestion"]);
    } finally {
      await world.stop();
    }
  });

  it("holds the next message in the runtime until the turn under way ends", async () => {
    const inputs: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const runtime = runtimeOf("claude", async (turn) => {
      inputs.push(turn.input);
      if (inputs.length === 1) {
        turn.say("working");
        await gate;
      }
      turn.say("done");
    });
    const world = await World.start({ runtimes: registryOf(runtime) });
    try {
      const { conversation } = await world.chat();
      const first = await world.send({
        conversationId: conversation.id,
        text: "hello",
      });
      await world.settled(conversation.id, first.replies[0]!.id, "working");
      const queued = await world.send({
        conversationId: conversation.id,
        text: "later please",
        mode: "queue",
      });
      expect(inputs).toHaveLength(1);
      expect(queued.replies).toHaveLength(1);
      release();
      await world.settled(conversation.id, first.replies[0]!.id, "done");
      await world.settled(conversation.id, queued.replies[0]!.id, "done");
      expect(inputs[1]).toBe("later please");
    } finally {
      await world.stop();
    }
  });

  it("delivers a queued line into the turn under way, and a group cannot", async () => {
    let steered = "";
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const runtime = runtimeOf("claude", async (turn) => {
      turn.say("working");
      const started = Date.now();
      while (turn.steered.length === 0 && Date.now() - started < 4_000) {
        await new Promise((done) => setTimeout(done, 15));
      }
      steered = turn.steered.join("\n");
      await gate;
      turn.say("done");
    });
    let world: World | undefined;
    try {
      world = await World.start({ runtimes: registryOf(runtime) });
      const { agent, project, conversation } = await world.chat();
      const first = await world.send({
        conversationId: conversation.id,
        text: "hello",
      });
      await world.settled(conversation.id, first.replies[0]!.id, "working");
      const queued = await world.send({
        conversationId: conversation.id,
        text: "later please",
        mode: "queue",
      });
      const sent = await world.call<{ landed: string; delivered: boolean }>(
        "conversations",
        "deliverNow",
        { conversationId: conversation.id, messageId: queued.message.id },
      );
      expect(sent.landed).toBe("steered");
      expect(sent.delivered).toBe(true);
      await until(
        () => steered === "later please",
        "the queued line to join the turn",
      );
      const sessionId = world.members(conversation.id)[0]?.sessionId ?? "";
      world.client.wire.subscribe(`sessions.${sessionId}`);
      await until(
        () =>
          section<{ canWithdraw: boolean; children: number }>(
            world!.client,
            `sessions.${sessionId}`,
            "ledger",
          )?.canWithdraw === true,
        "the runtime ledger",
      );
      expect(
        section<{ children: number }>(
          world.client,
          `sessions.${sessionId}`,
          "ledger",
        )?.children,
      ).toBe(0);
      const bob = await world.agent("Bob");
      const group = await world.conversation(project.project.id, [
        agent.id,
        bob.id,
      ]);
      const refused = await world.call<{ landed: string; delivered: boolean }>(
        "conversations",
        "deliverNow",
        { conversationId: group.id, messageId: queued.message.id },
      );
      expect(refused.landed).toBe("rejected");
      expect(refused.delivered).toBe(false);
      release();
      await world.settled(conversation.id, first.replies[0]!.id, "done");
    } finally {
      release();
      await world?.stop();
    }
  });

  it("tells a one-seat prompt who typed it, and not a group's", async () => {
    const seen: (string | undefined)[] = [];
    const inner = scriptedRuntime({
      id: "claude",
      brand: { name: "Claude Code", icon: null },
      turn: async (turn) => {
        turn.say("ok");
      },
    });
    const { fork: _fork, ...refused } = inner.refusedSessionOptions ?? {};
    const runtime: Runtime = {
      ...inner,
      refusedSessionOptions: refused,
      session: async (installation, options, context) => {
        const session = await inner.session(installation, options, context);
        return new Proxy(session, {
          get(target, prop, receiver) {
            if (prop === "prompt") {
              return (input: string, opts?: PromptOptions) => {
                seen.push(opts?.origin?.kind);
                return target.prompt(input, opts);
              };
            }
            const value = Reflect.get(target, prop, receiver);
            return typeof value === "function"
              ? (value as (...args: never[]) => unknown).bind(target)
              : value;
          },
        });
      },
    };
    const world = await World.start({ runtimes: registryOf(runtime) });
    try {
      const { agent, project, conversation } = await world.chat();
      const alone = await world.send({
        conversationId: conversation.id,
        text: "hello",
      });
      await world.settled(conversation.id, alone.replies[0]!.id, "done");
      const bob = await world.agent("Bob");
      const group = await world.conversation(project.project.id, [
        agent.id,
        bob.id,
      ]);
      const sent = await world.send({
        conversationId: group.id,
        text: "hello group",
        mentions: [agent.id],
      });
      await world.settled(group.id, sent.replies[0]!.id, "done");
      expect(seen[0]).toBe("user");
      expect(seen[1]).toBeUndefined();
    } finally {
      await world.stop();
    }
  });

  it("offers commands and invocable skills only in a one-seat chat", async () => {
    const inner = runtimeOf("claude", async (turn) => {
      turn.say("ok");
    });
    const listed = <T>(items: readonly T[]) => ({
      kind: "ok" as const,
      scope: { kind: "workspace" as const, cwd: "/" },
      observedAt: "2020-01-01T00:00:00.000Z",
      view: "discovered" as const,
      items,
      partial: false,
    });
    const runtime: Runtime = {
      ...inner,
      commands: async () =>
        listed([{ name: "compact", description: "Shrink" }]),
      skills: async () =>
        listed([
          { name: "ship", description: "Ship it", userInvocable: true },
          { name: "hidden", userInvocable: false },
        ]),
    };
    const world = await World.start({ runtimes: registryOf(runtime) });
    try {
      const { agent, project, conversation } = await world.chat();
      const direct = await world.call<{ commands: { name: string }[] }>(
        "conversations",
        "commands",
        { conversationId: conversation.id },
      );
      expect(direct.commands.map((command) => command.name).sort()).toEqual([
        "compact",
        "ship",
      ]);
      const bob = await world.agent("Bob");
      const group = await world.conversation(project.project.id, [
        agent.id,
        bob.id,
      ]);
      const shared = await world.call<{ commands: { name: string }[] }>(
        "conversations",
        "commands",
        { conversationId: group.id },
      );
      expect(shared.commands).toEqual([]);
    } finally {
      await world.stop();
    }
  });
});

const SHIP = {
  request: {
    tool_name: "AskUserQuestion",
    input: {
      questions: [
        {
          question: "Ship it?",
          header: "Ship",
          options: [{ label: "Yes" }, { label: "No" }],
          multiSelect: false,
        },
      ],
    },
  },
};

/**
 * A Claude that accepts `userQuestions: "host"` and, on its first turn, asks one question
 * through the same event OAR would record. Later turns just answer.
 */
function questioning(hooks: { ask: (answer: UserQuestionAnswer) => void }): {
  runtime: Runtime;
  opened: SessionOptions[];
} {
  const opened: SessionOptions[] = [];
  let ask: (body: unknown) => Promise<UserQuestionAnswer> = () =>
    Promise.reject(new Error("the session is not open"));
  const inner = scriptedRuntime({
    id: "claude",
    brand: { name: "Claude Code", icon: null },
    turn: async (turn) => {
      if (!turn.input.includes("look at this")) {
        turn.say("ok");
        return;
      }
      turn.say("one moment");
      const answer = await ask(SHIP);
      hooks.ask(answer);
      turn.say(" heard");
    },
  });
  const {
    fork: _fork,
    userQuestions: _questions,
    ...refused
  } = inner.refusedSessionOptions ?? {};
  const runtime: Runtime = {
    ...inner,
    refusedSessionOptions: refused,
    session: async (installation, sessionOptions, context) => {
      opened.push(sessionOptions);
      const session = await inner.session(
        installation,
        sessionOptions,
        context,
      );
      const wrapped = hostQuestions(session);
      ask = wrapped.ask;
      return wrapped.session;
    },
  };
  return { runtime, opened };
}

/** The session, plus a way for its script to ask the host one question. */
function hostQuestions(session: Session): {
  session: Session;
  ask: (body: unknown) => Promise<UserQuestionAnswer>;
} {
  const observers = new Set<(event: Event) => void>();
  let pending: {
    requestId: string;
    body: unknown;
    resolve: (answer: UserQuestionAnswer) => void;
  } | null = null;
  const wrapped = new Proxy(session, {
    get(target, prop, receiver) {
      if (prop === "answerQuestion")
        return async (requestId: string, answer: UserQuestionAnswer) => {
          if (pending?.requestId !== requestId)
            return {
              kind: "rejected" as const,
              requestId,
              code: "unknown_request" as const,
              reason: "no question is waiting",
            };
          const resolve = pending.resolve;
          pending = null;
          resolve(answer);
          return {
            kind: "answered" as const,
            requestId,
            seq: 1,
            response: {
              kind: "response" as const,
              requestId,
              sessionId: target.id,
              agentPath: [] as string[],
              seq: 1,
              receivedAt: Date.now(),
              body: { kind: "answered" as const },
            },
          };
        };
      if (prop === "records")
        return () => {
          const rows = target.records();
          if (pending === null) return rows;
          return [
            ...rows,
            {
              kind: "request" as const,
              id: pending.requestId,
              direction: "toApp" as const,
              sessionId: target.id,
              agentPath: [] as string[],
              seq: 1,
              receivedAt: Date.now(),
              body: {
                kind: "native" as const,
                type: "can_use_tool",
                native: pending.body,
              },
            },
          ];
        };
      if (prop === "events")
        return (
          observer: (event: Event) => void,
          options?: Parameters<Session["events"]>[1],
        ) => {
          observers.add(observer);
          const off = target.events(observer, options);
          return () => {
            observers.delete(observer);
            off();
          };
        };
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function"
        ? (value as (...args: unknown[]) => unknown).bind(target)
        : value;
    },
  });
  return {
    session: wrapped,
    ask: (body) =>
      new Promise((resolve) => {
        pending = { requestId: "q-1", body, resolve };
        const event = {
          kind: "app_request",
          requestId: "q-1",
          type: "can_use_tool",
          sessionId: session.id,
          agentPath: [],
          seq: 1,
          receivedAt: Date.now(),
        } as Event;
        for (const observer of observers) observer(event);
      }),
  };
}
