/*
 * The engine: who a message wakes, and how a reply runs.
 *
 * The rules are eta's (`apps/eta/src/conversations/engine.ts`, 0xfe-project/eta, MIT; see
 * VENDORED.md), on this host's parts: a reply is a turn of the member's runtime session
 * (`sessions`), told with a briefing of what it has not seen (`briefing.ts`); what the turn said
 * is folded into rows on the way (`sessions/fold.ts`) and kept on the reply's row (`reply.ts`)
 * when it ends.
 *
 * - A lane per (conversation, agent): one reply of an agent in flight at a time in a
 *   conversation, the rest queued behind it in the order they came.
 * - A send joins the reply in flight by default (`steer`, ADR-0001); `queue` starts another behind
 *   it. When there is none to join (it ended under the message, the runtime takes no steer), the
 *   message gets a reply of its own, so the words are not lost.
 *
 * Changed from eta:
 * - Nothing is held back. A message whose every reader is busy is a message of the conversation at
 *   once, with its replies queued behind those in flight. (eta writes it aside as `held` until a
 *   lane is free; the row ends in the same place either way.)
 * - An agent wakes another by naming it: `@Name` at the start of a line of its reply. eta gives
 *   agents a `mention` tool; a runtime reached through oar has its own tools and none of this
 *   host's, so the name in the text is the mention. The same wake budget caps it.
 */
import { mentionedMembers } from "@eta/client-contracts/composer-target";
import { routeMessage } from "@eta/client-contracts/routing";
import type { InputImage } from "@botiverse/oar";
import type {
  AttachmentView,
  MessageStatus,
  MessageView,
  SendResult,
} from "@eta/client-contracts";
import { basename } from "node:path";
import type { AgentSnapshot } from "../agents";
import type { Attachments } from "../attachments";
import { Agents } from "../agents";
import type { ProjectRecord, Projects } from "../projects";
import { Sessions, Unavailable } from "../sessions";
import { offline } from "../ssh/runtimes";
import { explain } from "../sessions/failure";
import { type RunOutcome } from "../sessions";
import { laneKey, messageOf, newId, type Store } from "../store";
import { Refusal } from "../wire";
import { briefing, type Briefing, filesOfRow } from "./briefing";
import { replyOf } from "./reply";
import {
  type ConversationRecord,
  Conversations,
  IN_FLIGHT,
  type MessageRecord,
  RESTART_TEXT,
  Timeline,
  WAKE_BUDGET,
} from "./store";

/** What an agent's mention may do, given how many its user message has started. */
export type BudgetVerdict = "wake" | "wake_last" | "capped";

/**
 * `spent` counts the mention being judged. The fifth still wakes, with a reminder alongside it;
 * after that a mention is only context, until the user speaks again and starts a new budget.
 * (eta's `judgeMention`, MIT.)
 */
export function judgeMention(spent: number): BudgetVerdict {
  if (spent > WAKE_BUDGET) return "capped";
  return spent === WAKE_BUDGET ? "wake_last" : "wake";
}

/**
 * The members a reply names: `@Name` at the start of one of its lines, in any case, the name whole
 * (so `@Al` is not `@Alice`). The agent itself is never woken by its own reply.
 */
export function namedIn(
  text: string,
  members: readonly { id: string; name: string }[],
  self: string,
): string[] {
  // A longer name first, so `@Alice Smith` is not read as `@Alice`.
  const byLength = [...members].sort((a, b) => b.name.length - a.name.length);
  const ids: string[] = [];
  for (const line of text.split("\n")) {
    const trimmed = line.trimStart();
    if (!trimmed.startsWith("@")) continue;
    const rest = trimmed.slice(1);
    const found = byLength.find(
      (member) =>
        member.id !== self && member.name !== "" && names(rest, member.name),
    );
    if (found !== undefined && !ids.includes(found.id)) ids.push(found.id);
  }
  return ids;
}

/** Whether a text begins with a name, in any case, ending at a word boundary (space, punctuation, the end). */
function names(text: string, name: string): boolean {
  if (!text.toLowerCase().startsWith(name.toLowerCase())) return false;
  const after = text.charAt(name.length);
  return after === "" || !/[\p{L}\p{N}_]/u.test(after);
}

/** A reply under way in a lane, and what can be done to it while it is. */
interface Running {
  replyId: string;
  /** The session the turn runs in; it may have moved by the time the turn starts. */
  sessionId: string;
  /** Words into the turn; false when the runtime took none. */
  steer: (sessionId: string, text: string) => Promise<boolean>;
  /** Stop the turn. */
  stop: (sessionId: string) => Promise<void>;
}

export interface SendInput {
  conversationId: string;
  text: string;
  mentions?: readonly string[] | undefined;
  /**
   * How it meets a reply in flight: `steer` (the default, ADR-0001) joins it; `queue` waits and
   * gets a reply of its own.
   */
  mode?: "queue" | "steer" | undefined;
  clientId?: string | undefined;
  blocks?: readonly (readonly [number, number])[] | undefined;
  attachments?: readonly string[] | undefined;
  /**
   * Set when a chat platform wrote this message. Kept on the row so the reply that answers it
   * can be sent back to that person (`channels/`).
   */
  channel?: import("../channels/mark").ChannelMark | undefined;
}

export interface EngineDeps {
  store: Store;
  agents: Agents;
  projects: Projects;
  sessions: Sessions;
  /** The files a message carries: what it claims, and what its readers are told of them. */
  attachments: Attachments;
  warn: (message: string) => void;
  /** What a runtime is called in a sentence (a failed reply names it), as the machine it runs on says of it. */
  label: (runtimeId: string, machineId?: string | null) => string;
  /** The machine an agent runs on, as a failed reply's sentence names it when it is not this one (`sessions/failure.ts`). */
  elsewhere?: ((machineId?: string | null) => string | null) | undefined;
  /** The conversations whose lists or timelines moved. */
  changed: (conversationIds: readonly string[]) => void;
  /** How long a closing host waits for the replies it stopped to end. */
  stopGraceMs?: number;
  now?: () => number;
  /**
   * The machines: this one, and how an SSH one stands. A message for a conversation on an SSH
   * host wakes agents there, so it is refused (`machine_offline`) while the host is not linked,
   * before it is written.
   */
  machines?:
    | { primaryId: string; online(machineId: string): boolean }
    | undefined;
  /** A reply reached `done`: a channel sends it back to the person it answers. */
  onReply?:
    | ((reply: MessageRecord, conversation: ConversationRecord) => void)
    | undefined;
}

/** Whether a stopped reply produced no text, thinking, tool calls, or process steps. */
function isEmptyStoppedReply(row: MessageRecord): boolean {
  if (
    row.author !== "agent" ||
    row.kind !== "message" ||
    row.status !== "stopped"
  )
    return false;
  if (row.text.trim() !== "" || row.thinking.trim() !== "") return false;
  if (Array.isArray(row.data.activity) && row.data.activity.length > 0)
    return false;
  if (
    Array.isArray(row.data.process) &&
    row.data.process.some(
      (step) =>
        typeof step === "object" &&
        step !== null &&
        (step as { type?: unknown }).type !== "steer",
    )
  )
    return false;
  return true;
}

/** Statuses a reply has left for good. */
const ENDED: ReadonlySet<MessageStatus> = new Set([
  "done",
  "failed",
  "stopped",
]);

export class Engine {
  readonly #store: Store;
  readonly #conversations: Conversations;
  readonly #timeline: Timeline;
  readonly #agents: Agents;
  readonly #projects: Projects;
  readonly #sessions: Sessions;
  readonly #attachments: Attachments;
  readonly #warn: (message: string) => void;
  readonly #label: (runtimeId: string, machineId?: string | null) => string;
  readonly #elsewhere: (machineId?: string | null) => string | null;
  readonly #changed: (conversationIds: readonly string[]) => void;
  readonly #stopGraceMs: number;
  readonly #machines:
    | { primaryId: string; online(machineId: string): boolean }
    | undefined;
  readonly #onReply:
    | ((reply: MessageRecord, conversation: ConversationRecord) => void)
    | undefined;
  /** The lanes: what each (conversation, agent) still has to run, in order. */
  readonly #chains = new Map<string, Promise<void>>();
  /** The reply each lane has under way. */
  readonly #running = new Map<string, Running>();
  #closing = false;

  constructor(deps: EngineDeps) {
    this.#store = deps.store;
    this.#conversations = new Conversations(deps.store, deps);
    this.#timeline = new Timeline(deps.store, deps);
    this.#agents = deps.agents;
    this.#projects = deps.projects;
    this.#sessions = deps.sessions;
    this.#attachments = deps.attachments;
    this.#warn = deps.warn;
    this.#label = deps.label;
    this.#elsewhere = deps.elsewhere ?? (() => null);
    this.#changed = deps.changed;
    this.#stopGraceMs = deps.stopGraceMs ?? 8_000;
    this.#machines = deps.machines;
    this.#onReply = deps.onReply;
  }

  get conversations(): Conversations {
    return this.#conversations;
  }

  get timeline(): Timeline {
    return this.#timeline;
  }

  /* ---------------------------------------------------------------- send */

  /**
   * The user says something. The row is written and the wakes are queued before this returns; the
   * runs happen after it. A `steer` joins an agent that is already answering instead of starting a
   * second reply, and a retry with the same `clientId` is the same message.
   */
  async send(input: SendInput): Promise<SendResult> {
    const conversation = this.#conversations.require(input.conversationId);
    const files = input.attachments ?? [];
    // Absent and blank are the same complaint: there is nothing to say. Files alone are something
    // to say, though: a screenshot with no words is a message.
    const text = (input.text ?? "").trim();
    if (text === "" && files.length === 0)
      throw new Refusal("empty", "there is nothing in the message to send");
    // A conversation on an SSH host wakes agents there: while the host is not linked, nothing can
    // be asked of it, and the message is not written (`machine_offline`).
    const machines = this.#machines;
    if (machines !== undefined) {
      const project = this.#projects.get(conversation.projectId);
      if (
        project !== undefined &&
        project.machineId !== machines.primaryId &&
        !machines.online(project.machineId)
      )
        throw offline(project.machineId);
    }
    if (input.clientId !== undefined) {
      if (input.clientId === "" || input.clientId.length > 128)
        throw new Refusal(
          "bad_client_id",
          "clientId must be 1 to 128 characters",
        );
      const earlier = this.#timeline.get(input.clientId);
      if (earlier !== undefined) {
        if (
          earlier.conversationId !== conversation.id ||
          earlier.author !== "user"
        )
          throw new Refusal(
            "client_id_taken",
            `clientId ${input.clientId} is taken`,
          );
        return this.#sent(earlier);
      }
    }
    const blocks = input.blocks ?? [];
    if (
      !blocks.every(
        (pair) =>
          pair.length === 2 && pair.every((n) => Number.isInteger(n) && n >= 0),
      )
    )
      throw new Refusal(
        "bad_blocks",
        "blocks are [start, end) pairs of integers",
      );

    const id = input.clientId ?? newId();
    const planned: { agentId: string; join: boolean }[] = [];
    const replies: MessageRecord[] = [];
    let message!: MessageRecord;
    let carried: AttachmentView[] = [];
    this.#store.transaction(() => {
      const routing = routeMessage(conversation.kind, {
        members: this.#conversations
          .participants(conversation.id)
          .map((one) => one.agentId),
        mentions: input.mentions ?? [],
        steward: conversation.stewardId,
      });
      // The files it carries, claimed in this write: a send that fails leaves them unsent, and the
      // same ids go with the retry.
      carried = this.#attachments.claim(
        { kind: "conversation", id: conversation.id },
        files,
      );
      for (const agentId of routing.targets)
        planned.push({
          agentId,
          join:
            input.mode !== "queue" && this.#joinable(conversation.id, agentId),
        });
      message = this.#timeline.append({
        id,
        conversationId: conversation.id,
        kind: "message",
        author: "user",
        text,
        mentions: routing.named,
        // A user's message is the root of whatever branch of replies it starts.
        rootMessageId: id,
        data: {
          // The agents it woke, and the ones whose turn it joined: what a briefing says a row was for.
          woke: planned
            .filter((target) => !target.join)
            .map((target) => target.agentId),
          joined: planned
            .filter((target) => target.join)
            .map((target) => target.agentId),
          // The files it carries, as the page draws them and as its readers are told.
          ...(carried.length === 0 ? {} : { attachments: carried }),
          // Where the sender's folded pastes sit in `text`, kept as sent and never read.
          ...(blocks.length === 0 ? {} : { blocks }),
          // Who on a chat platform wrote it, so the reply can be sent back there.
          ...(input.channel === undefined ? {} : { channel: input.channel }),
        },
      });
      for (const target of planned)
        if (!target.join)
          replies.push(
            this.#timeline.reply(conversation.id, target.agentId, message),
          );
    });

    const joined: string[] = [];
    for (const target of planned) {
      if (!target.join) continue;
      try {
        await this.#join(conversation, target.agentId, message);
        joined.push(target.agentId);
      } catch (error) {
        // It could not join (the turn ended under it, the session would not take it): answer it as
        // a reply of its own instead, so the words are not lost.
        this.#warn(
          `[conversations] could not steer ${target.agentId}: ${messageOf(error)}`,
        );
        replies.push(
          this.#timeline.reply(conversation.id, target.agentId, message),
        );
      }
    }
    if (joined.length !== planned.filter((target) => target.join).length)
      this.#timeline.setData(message.id, {
        ...message.data,
        woke: replies.map((reply) => reply.agentId),
        joined,
      });
    for (const reply of replies)
      this.#schedule(conversation.id, reply.agentId ?? "", reply.id);
    this.#changed([conversation.id]);
    return this.#sent(this.#timeline.get(message.id) ?? message);
  }

  /** What a send did, read back from the rows it wrote: a retried send answers the same. */
  #sent(message: MessageRecord): SendResult {
    const replies = this.#timeline.repliesTo(message.id);
    const joined = Array.isArray(message.data.joined)
      ? (message.data.joined as string[])
      : [];
    return {
      message,
      replies,
      joined,
      nobody: replies.length === 0 && joined.length === 0,
    };
  }

  /** Whether there is a turn to steer: the member's reply is running, and is not being stopped. */
  #joinable(conversationId: string, agentId: string): boolean {
    const running = this.#running.get(laneKey(conversationId, agentId));
    return (
      running !== undefined &&
      this.#timeline.get(running.replyId)?.status !== "stopping"
    );
  }

  /**
   * Put a message into the turn an agent is already running. It is told what it has not seen, like
   * any wake, and the words arrive at the turn's next boundary.
   */
  async #join(
    conversation: ConversationRecord,
    agentId: string,
    message: MessageRecord,
  ): Promise<void> {
    const agent = this.#agents.require(agentId);
    const participant = this.#conversations.participant(
      conversation.id,
      agentId,
    );
    const running = this.#running.get(laneKey(conversation.id, agentId));
    if (participant?.sessionId == null || running === undefined)
      throw new Error("there is no turn to join");
    const told = await this.#briefingFor(
      conversation,
      participant,
      message,
      agent,
      // A steer joins a session that is already running; never frame it as a fresh session even if
      // `lastSeq` was reset to 0 mid-turn (for example after `#replace`).
      true,
    );
    if (!(await running.steer(participant.sessionId, told.text)))
      throw new Error("the runtime would not take the words");
    this.#conversations.setSeen(conversation.id, agentId, told.seen);
  }

  /* ---------------------------------------------------------------- stop */

  /** Stop one reply, or every reply in flight in a conversation. Returns the rows as they now read. */
  stop(conversationId: string, messageId?: string): MessageView[] {
    const conversation = this.#conversations.require(conversationId);
    const rows =
      messageId === undefined
        ? this.#timeline.active(conversationId)
        : [this.#timeline.get(messageId)].filter(
            (row): row is MessageRecord =>
              row !== undefined &&
              row.conversationId === conversationId &&
              IN_FLIGHT.includes(row.status),
          );
    const stopped = rows.flatMap((row) => this.#stopRow(row));
    if (stopped.length > 0) this.#changed([conversationId]);
    return stopped;
  }

  /**
   * When every reply of an agent, everywhere, has ended and its lane is empty: what a caller that
   * takes the agent away waits for, so no reply is written after it is gone.
   */
  async drained(agentId: string): Promise<void> {
    const suffix = `\u0000${agentId}`;
    for (let guard = 0; guard < 20; guard++) {
      const chains = [...this.#chains]
        .filter(([key]) => key.endsWith(suffix))
        .map(([, chain]) => chain.catch(() => undefined));
      if (chains.length === 0) return;
      await Promise.all(chains);
    }
  }

  /** Stop everything an agent has in flight, everywhere. */
  stopAgent(agentId: string): void {
    const touched = new Set<string>();
    for (const row of this.#timeline.active()) {
      if (row.agentId !== agentId) continue;
      if (this.#stopRow(row).length > 0) touched.add(row.conversationId);
    }
    if (touched.size > 0) this.#changed([...touched]);
  }

  /* ---------------------------------------------------------------- context */

  /**
   * Start every member's context over. After many compactions a context decays, and the way out
   * is a new session on the runtime. Refused while a reply is in flight: the run holds its
   * session. What the members are told next is only what is said after this.
   */
  async resetContext(conversationId: string): Promise<number> {
    const conversation = this.#conversations.require(conversationId);
    const lane = `${conversation.id}\u0000`;
    if (
      this.#timeline.active(conversation.id).length > 0 ||
      [...this.#chains.keys()].some((key) => key.startsWith(lane))
    )
      throw new Refusal(
        "busy",
        "a reply is still running here; stop it before clearing the context",
      );
    const cleared = await this.#sessions.clearConversation(conversation.id);
    this.#store.transaction(() => {
      const marker = this.#timeline.system(
        conversation.id,
        "Context cleared. New session.",
        { event: "context_cleared" },
      );
      // Advance every participant's read mark past the divider so the next fresh session starts
      // clean without replaying rows before the divider (while keeping timeline history intact).
      this.#conversations.resetSeen(conversation.id, marker.seq);
    });
    this.#changed([conversation.id]);
    return cleared.length;
  }

  /**
   * Retract a tail user message whose reply was stopped before producing any output (no text,
   * thinking, tool calls, or non-steer steps). Drops the empty stopped reply and (unless
   * `keepMessage` is set) the user message itself, unclaiming its attachments so it can be edited
   * and re-sent from the composer. Returns `{ retracted: false }` if anything produced output or
   * newer rows followed.
   */
  retract(input: {
    conversationId: string;
    messageId: string;
    keepMessage?: boolean | undefined;
  }): { retracted: boolean; message?: MessageView } {
    const conversation = this.#conversations.require(input.conversationId);
    const lane = `${conversation.id}\u0000`;
    if (
      this.#timeline.active(conversation.id).length > 0 ||
      [...this.#chains.keys()].some((key) => key.startsWith(lane))
    )
      return { retracted: false };
    const message = this.#timeline.get(input.messageId);
    if (
      message === undefined ||
      message.conversationId !== conversation.id ||
      message.author !== "user" ||
      message.kind !== "message" ||
      message.data.channel !== undefined
    )
      return { retracted: false };
    const tail = this.#timeline.after(conversation.id, message.seq);
    if (
      tail.length === 0 ||
      !tail.every(
        (row) => row.replyToId === message.id && isEmptyStoppedReply(row),
      )
    )
      return { retracted: false };
    this.#store.transaction(() => {
      if (input.keepMessage === true) {
        this.#timeline.deleteAfter(conversation.id, message.seq);
        this.#conversations.capSeen(conversation.id, message.seq);
        return;
      }
      const prevSeq = this.#timeline.previousSeq(conversation.id, message.seq);
      this.#timeline.deleteAfter(conversation.id, prevSeq);
      this.#conversations.capSeen(conversation.id, prevSeq);
      this.#attachments.unclaim(
        { kind: "conversation", id: conversation.id },
        filesOfRow(message).map((file) => file.id),
      );
    });
    this.#changed([conversation.id]);
    return input.keepMessage === true
      ? { retracted: true }
      : { retracted: true, message };
  }

  /**
   * Edit a user message and re-run from there: stop what is in flight, drop every row after it,
   * clear each member's session, and queue new replies to the (possibly edited) prompt. The kept
   * rows before it are told again via briefing in the fresh sessions.
   */
  async rewind(input: {
    conversationId: string;
    messageId: string;
    text?: string | undefined;
  }): Promise<SendResult> {
    const conversation = this.#conversations.require(input.conversationId);
    const message = this.#timeline.get(input.messageId);
    if (
      message === undefined ||
      message.conversationId !== conversation.id ||
      message.author !== "user" ||
      message.kind !== "message"
    )
      throw new Refusal(
        "unknown_message",
        `no user message is ${input.messageId}`,
      );

    const machines = this.#machines;
    if (machines !== undefined) {
      const project = this.#projects.get(conversation.projectId);
      if (
        project !== undefined &&
        project.machineId !== machines.primaryId &&
        !machines.online(project.machineId)
      )
        throw offline(project.machineId);
    }

    const text = (input.text ?? message.text).trim();
    const carried = filesOfRow(message);
    if (text === "" && carried.length === 0)
      throw new Refusal("empty", "there is nothing in the message to send");

    // Stop what is still running, then wait for its lanes so the rows can be deleted.
    this.stop(conversation.id);
    const lane = `${conversation.id}\u0000`;
    await settlesWithin(
      Promise.all(
        [...this.#chains]
          .filter(([key]) => key.startsWith(lane))
          .map(([, chain]) => chain.catch(() => undefined)),
      ),
      this.#stopGraceMs,
    );
    if (
      this.#timeline.active(conversation.id).length > 0 ||
      [...this.#chains.keys()].some((key) => key.startsWith(lane))
    )
      throw new Refusal(
        "busy",
        "a reply is still running here; stop it before rewinding",
      );

    const replies: MessageRecord[] = [];
    this.#store.transaction(() => {
      this.#timeline.deleteAfter(conversation.id, message.seq);
      if (text !== message.text) this.#timeline.setText(message.id, text);
      const members = this.#conversations
        .participants(conversation.id)
        .map((one) => one.agentId);
      // The old row's mentions named the previous wording. A new wording names who it names.
      const mentions =
        text === message.text
          ? message.mentions
          : mentionedMembers(
              text,
              members.map((id) => ({
                id,
                name: this.#agents.get(id)?.name ?? id,
              })),
            );
      const routing = routeMessage(conversation.kind, {
        members,
        mentions,
        steward: conversation.stewardId,
      });
      const planned = routing.targets.map((agentId) => ({ agentId }));
      const current = this.#timeline.get(message.id) ?? message;
      this.#timeline.setData(message.id, {
        ...current.data,
        woke: planned.map((target) => target.agentId),
        joined: [],
      });
      this.#timeline.setMentions(message.id, routing.named);
      for (const target of planned)
        replies.push(
          this.#timeline.reply(
            conversation.id,
            target.agentId,
            this.#timeline.get(message.id) ?? current,
          ),
        );
    });

    await this.#sessions.clearConversation(conversation.id);
    // Briefing starts from the beginning of what was kept, in the new sessions.
    this.#conversations.resetSeen(conversation.id, 0);

    for (const reply of replies)
      this.#schedule(conversation.id, reply.agentId ?? "", reply.id);
    this.#changed([conversation.id]);
    return this.#sent(this.#timeline.get(message.id) ?? message);
  }

  /** A reply stops. One waiting for its turn ends now; one running is told to stop and ends when its run does. */
  #stopRow(row: MessageRecord): MessageRecord[] {
    if (
      row.author !== "agent" ||
      row.agentId === null ||
      !IN_FLIGHT.includes(row.status)
    )
      return [];
    if (row.status === "stopping") return [row];
    if (row.status === "queued") {
      this.#timeline.transition(row.id, ["queued"], "stopped");
      return [this.#timeline.get(row.id) ?? row];
    }
    this.#timeline.transition(
      row.id,
      ["working", "waiting_for_input"],
      "stopping",
    );
    const running = this.#running.get(laneKey(row.conversationId, row.agentId));
    if (running !== undefined && running.replyId === row.id)
      void running.stop(running.sessionId);
    return [this.#timeline.get(row.id) ?? row];
  }

  /* ---------------------------------------------------------------- running */

  /** Queue a reply behind whatever its member's lane is doing. */
  #schedule(conversationId: string, agentId: string, replyId: string): void {
    const key = laneKey(conversationId, agentId);
    const next = (this.#chains.get(key) ?? Promise.resolve())
      .then(() => this.#execute(replyId))
      .catch((error: unknown) => {
        this.#warn(
          `[conversations] a reply could not run: ${messageOf(error)}`,
        );
      });
    this.#chains.set(key, next);
    // A lane with nothing left holds no promise behind.
    void next.finally(() => {
      if (this.#chains.get(key) === next) this.#chains.delete(key);
    });
  }

  /** Take a member out of a conversation: what it has in flight there is stopped first. */
  async part(conversationId: string, agentId: string): Promise<boolean> {
    await this.#halt(conversationId, agentId);
    return this.#conversations.remove(conversationId, agentId);
  }

  /**
   * Name the steward. A chat of several picks one of its members, or none at all: only the seat
   * changes hands, and the members go on as they are. A bot's seat is one agent, so naming
   * someone else stops what the agent in it is saying and puts the new one in that seat; its seat
   * is never cleared, since nobody else would answer.
   */
  async appoint(
    conversationId: string,
    agentId: string | null,
  ): Promise<ConversationRecord> {
    const conversation = this.#conversations.require(conversationId);
    const project = this.#projects.require(conversation.projectId);
    // A seat of one, handed to an agent who is not in it: the bot changes agent, and the session
    // the one leaving held there goes with it.
    const replacing =
      agentId !== null &&
      this.#conversations.participants(conversationId).length === 1 &&
      this.#conversations.participant(conversationId, agentId) === undefined;
    let nextProject: ProjectRecord | undefined;
    if (replacing && agentId !== null) {
      const next = agentId;
      if (this.#agents.get(next) === undefined)
        throw new Refusal("unknown_agent", `no agent is ${next}`, {
          id: next,
        });
      // A general (`agent_home`) conversation moves with its seat to the incoming agent's own
      // `agent_home`, so switching agents never leaves someone running in another agent's folder.
      if (project.kind === "agent_home" && next !== project.ownerAgentId)
        nextProject = this.#agents.ensureHome(next);
      for (const member of this.#conversations.participants(conversationId))
        await this.#halt(conversationId, member.agentId);
    }
    this.#conversations.setSteward(conversationId, agentId, {
      agentOf: (id) => this.#agents.get(id),
      project,
      ...(nextProject === undefined ? {} : { nextProject }),
    });
    // The agent who left still holds a session. Drop it so the new one starts clean.
    if (replacing) await this.#sessions.clearConversation(conversationId);
    return this.#conversations.require(conversationId);
  }

  /** Stop an agent's reply in flight and wait until that lane has ended. */
  async #halt(conversationId: string, agentId: string): Promise<void> {
    const key = laneKey(conversationId, agentId);
    for (const row of this.#timeline.active(conversationId))
      if (row.agentId === agentId) this.#stopRow(row);
    await (this.#chains.get(key) ?? Promise.resolve());
  }

  async #execute(replyId: string): Promise<void> {
    const reply = this.#timeline.get(replyId);
    // Stopped before its turn, or gone with its conversation: nothing to run.
    if (reply === undefined || reply.status !== "queued") return;
    const { conversationId } = reply;
    const fail = (code: string, text: string): void => {
      this.#timeline.finish(replyId, {
        status: "failed",
        text,
        data: { ...reply.data, code },
      });
    };
    if (this.#closing) return fail("restart", RESTART_TEXT);

    const conversation = this.#conversations.get(conversationId);
    const agent =
      reply.agentId === null ? undefined : this.#agents.get(reply.agentId);
    const participant =
      conversation === undefined || agent === undefined
        ? undefined
        : this.#conversations.participant(conversationId, agent.id);
    if (
      conversation === undefined ||
      agent === undefined ||
      participant === undefined
    )
      return fail("gone", "The agent is no longer part of this conversation.");
    const project = this.#projects.get(conversation.projectId);
    if (project === undefined)
      return fail("unavailable", "The conversation's project is gone.");
    const trigger = this.#timeline.get(reply.replyToId ?? "");
    if (trigger === undefined)
      return fail("gone", "The message this reply answers is gone.");

    // What it is told is settled before the row says it is working, so one push carries both.
    const told = await this.#briefingFor(
      conversation,
      participant,
      trigger,
      agent,
    );
    const session = this.#sessions.ensure(agent, conversation.id, project.path);
    if (participant.sessionId === null)
      this.#conversations.setSession(conversation.id, agent.id, session.id);

    const key = laneKey(conversationId, agent.id);
    const running: Running = {
      replyId,
      sessionId: session.id,
      steer: (sessionId, text) => this.#sessions.steer(sessionId, text),
      stop: (sessionId) => this.#sessions.stop(sessionId),
    };
    this.#running.set(key, running);
    // A stop that arrived while the lane was waiting for its turn.
    if (!this.#timeline.transition(replyId, ["queued"], "working")) {
      this.#running.delete(key);
      return;
    }
    this.#changed([conversationId]);
    try {
      // It has been shown everything up to its trigger: what comes after is news to it.
      this.#conversations.setSeen(conversation.id, agent.id, told.seen);
      const outcome = await this.#sessions.run(
        session,
        this.#snapshot(agent, conversation),
        `${this.#projectsNote(conversation)}${told.text}`,
        `${agent.name} · ${conversation.name}`,
        {
          go: () => this.#timeline.get(replyId)?.status === "working",
          // The row says where the run starts in the session. The page cannot tell from the
          // session: its view is sent on a pace of its own, so for a moment after this push the
          // newest things the view holds are still the last run's. Until then the row has said
          // only that it is working, and the page draws nothing of the session as the reply's.
          onStart: ({ runFrom, sessionId }) => {
            running.sessionId = sessionId;
            const row = this.#timeline.get(replyId);
            if (row === undefined) return;
            this.#timeline.setData(replyId, { ...row.data, runFrom });
            this.#changed([conversationId]);
          },
          // The turn's first prompt carries the images. A steer is text alone (`#join`).
          images: told.images,
        },
      );
      this.#settle(reply, outcome, agent, conversation);
    } catch (error) {
      this.#failed(reply, error);
    } finally {
      this.#running.delete(key);
      this.#changed([conversationId]);
    }
  }

  /**
   * What a member is told before its briefing when the group works in several projects: which they
   * are, where each is, and that its own session starts in the first. One project says nothing: its
   * session already starts there, and its briefing names no projects.
   */
  #projectsNote(conversation: ConversationRecord): string {
    const projects = conversation.projectIds
      .map((id) => this.#projects.get(id))
      .filter((project) => project !== undefined);
    if (projects.length < 2) return "";
    const lines = projects.map(
      (project) =>
        `- ${project.name === "" ? basename(project.path) : project.name} — ${project.path}`,
    );
    return `[projects in this conversation: ${projects.length}. Your session starts in the first; the others are reached by their paths.]\n${lines.join("\n")}\n\n`;
  }

  /** The turn ended: the reply's row gets its words, and what it keeps of the run. */
  #settle(
    reply: MessageRecord,
    outcome: RunOutcome,
    agent: AgentSnapshot,
    conversation: ConversationRecord,
  ): void {
    const current = this.#timeline.get(reply.id);
    // Ended by something else on the way (the host closing): what the run says then is nobody's.
    if (current === undefined || ENDED.has(current.status)) return;
    // What the run did with tools, and the order of its steps, stay on the row, so the page draws
    // it after the run as it did during it.
    const kept = replyOf(outcome.rows);
    const activity = {
      ...(kept.activity.length === 0 ? {} : { activity: kept.activity }),
      ...(kept.process.length === 0 ? {} : { process: kept.process }),
    };
    if (this.#closing && outcome.end.status === "aborted") {
      this.#timeline.finish(reply.id, {
        status: "failed",
        text: kept.text || RESTART_TEXT,
        thinking: kept.thinking,
        data: { ...current.data, ...activity, code: "restart" },
      });
    } else if (outcome.end.status === "failed") {
      // The row says why in a sentence a person reads; what the runtime said itself goes to
      // the log and the row's data (`sessions/failure.ts`).
      const runtime = this.#label(agent.runtime, agent.machineId);
      const said = explain(
        outcome.end,
        runtime,
        this.#elsewhere(agent.machineId),
      );
      this.#warn(
        `[conversations] ${agent.name} on ${agent.runtime} failed: ${said.detail}`,
      );
      this.#timeline.finish(reply.id, {
        status: "failed",
        text: said.text,
        thinking: kept.thinking,
        data: {
          ...current.data,
          ...activity,
          code: "run_failed",
          error: said.detail,
        },
      });
    } else {
      this.#timeline.finish(reply.id, {
        status: outcome.end.status === "aborted" ? "stopped" : "done",
        text: kept.text,
        thinking: kept.thinking,
        data: { ...current.data, ...activity },
      });
      if (outcome.end.status === "completed") {
        const finished = this.#timeline.get(reply.id) ?? reply;
        this.#wake(finished, agent, conversation);
        this.#onReply?.(finished, conversation);
      }
    }
  }

  /** The run could not be made at all: the runtime is not there, or would not open the conversation. */
  #failed(reply: MessageRecord, error: unknown): void {
    const current = this.#timeline.get(reply.id);
    if (current === undefined || ENDED.has(current.status)) return;
    const said = messageOf(error);
    if (error instanceof Unavailable)
      this.#timeline.finish(reply.id, {
        status: "failed",
        text: said,
        data: { ...current.data, code: "unavailable" },
      });
    else {
      this.#warn(`[conversations] a reply could not start: ${said}`);
      // The same rule as a run that failed (`sessions/failure.ts`): a sentence on the row, the
      // host's own words in the log and the row's data.
      this.#timeline.finish(reply.id, {
        status: "failed",
        text: "The reply could not be started. Retry, and if it repeats, look at the host's log.",
        data: { ...current.data, code: "run_failed", error: said },
      });
    }
  }

  /** A reply that names other members wakes them, under the wake budget of the message it descends from. */
  #wake(
    reply: MessageRecord,
    self: AgentSnapshot,
    conversation: ConversationRecord,
  ): void {
    if (reply.status !== "done" || reply.rootMessageId === null) return;
    const members = this.#conversations
      .participants(conversation.id)
      .flatMap((member) => {
        const agent = this.#agents.get(member.agentId);
        return agent === undefined ? [] : [{ id: agent.id, name: agent.name }];
      });
    const named = namedIn(reply.text, members, self.id);
    if (named.length === 0) return;
    const root = reply.rootMessageId;
    let verdict: BudgetVerdict = "capped";
    const woken: MessageRecord[] = [];
    this.#store.transaction(() => {
      verdict = judgeMention(
        this.#timeline.countWakes(conversation.id, root) + 1,
      );
      if (verdict === "capped") return;
      // Who it woke, for the next briefing ("to Alice; Alice replied").
      this.#timeline.setMentions(reply.id, named);
      this.#timeline.setData(reply.id, { ...reply.data, woke: named });
      for (const id of named)
        woken.push(
          this.#timeline.append({
            conversationId: conversation.id,
            kind: "message",
            author: "agent",
            agentId: id,
            status: "queued",
            rootMessageId: root,
            replyToId: reply.id,
            data: { wokeBy: "mention" },
          }),
        );
      if (verdict === "wake_last")
        this.#timeline.system(
          conversation.id,
          `This thread has used its ${WAKE_BUDGET} wake-ups; later mentions stay in the conversation but wake nobody until the user writes again.`,
          { event: "wake_budget", budget: WAKE_BUDGET },
        );
    });
    for (const row of woken)
      this.#schedule(conversation.id, row.agentId ?? "", row.id);
  }

  /* ---------------------------------------------------------------- what an agent is told */

  /**
   * What the agent is told for this wake, and how far that brings it: the rows it has not seen,
   * and then the row that woke it.
   */
  async #briefingFor(
    conversation: ConversationRecord,
    participant: {
      agentId: string;
      lastSeq: number;
      sessionId: string | null;
    },
    trigger: MessageRecord,
    me: AgentSnapshot,
    joining = false,
  ): Promise<Briefing & { images: readonly InputImage[] }> {
    // Placed before `briefing` is called: `filesOf` stays synchronous, and a push onto another
    // machine is the only thing here that waits.
    const onThisMachine =
      me.machineId === null || me.machineId === this.#machines?.primaryId;
    const imagesOk = await this.#sessions.takesImages(me.runtime, me.machineId);
    const rows = this.#timeline.after(conversation.id, participant.lastSeq);
    const shown = rows.some((row) => row.id === trigger.id)
      ? rows
      : [...rows, trigger];
    const handed = new Map<
      string,
      { lines: readonly string[]; images: readonly InputImage[] }
    >();
    for (const row of shown) {
      const files = filesOfRow(row);
      if (files.length === 0) continue;
      handed.set(
        row.id,
        await this.#attachments.tell(
          { kind: "conversation", id: conversation.id },
          files,
          onThisMachine,
          { machineId: me.machineId, images: imagesOk },
        ),
      );
    }
    return {
      ...briefing({
        conversation: conversation.name,
        me: me.id,
        lastSeq: participant.lastSeq,
        rows,
        trigger,
        nameOf: (message) => this.#nameOf(message),
        agentName: (agentId) =>
          this.#agents.get(agentId)?.name ?? "another agent",
        // Its own machine's paths, or the ones pushed onto another (`Attachments.tell`).
        filesOf: (message) => handed.get(message.id)?.lines ?? [],
        // A member holding no session is about to open one; one whose mark is back at the start
        // had its side rebuilt (`retireAgent`, `#replace`, a clearing, a rewind). Either way the
        // session that answers has none of the conversation in it, so it is told all of it again.
        // A steer (`joining`) lands in a live turn and never carries the fresh-session preamble.
        freshSession:
          !joining &&
          (participant.sessionId === null || participant.lastSeq === 0),
      }),
      // The images of the message that woke it: they go with this turn's first prompt.
      images: handed.get(trigger.id)?.images ?? [],
    };
  }

  #nameOf(message: MessageView): string {
    if (message.author === "user") return "the user";
    if (message.author === "system") return "system";
    return this.#agents.get(message.agentId ?? "")?.name ?? "another agent";
  }

  /** The agent as its session is opened for it: its standing instructions with who it is here in front. */
  #snapshot(
    agent: AgentSnapshot,
    conversation: ConversationRecord,
  ): AgentSnapshot {
    const others = this.#conversations
      .participants(conversation.id)
      .filter((member) => member.agentId !== agent.id);
    const header = [
      `In this conversation you are ${agent.name}. The user, and the other members, address you by that name.`,
    ];
    if (others.length > 0) {
      const first = this.#agents.get(others[0]?.agentId ?? "")?.name ?? "Name";
      header.push(
        `To bring a member in, start a line of your reply with @ and their name (as in "@${first}: ..."): they are woken, read your reply, and answer here.`,
      );
    }
    const instructions = agent.instructions.trim();
    return {
      ...agent,
      instructions: [header.join("\n"), instructions]
        .filter((part) => part !== "")
        .join("\n\n"),
    };
  }

  /* ---------------------------------------------------------------- closing */

  /**
   * The host is going away. Every reply in flight is stopped and, if it ends within the grace,
   * keeps what it said; the rest end as interrupted by a restart. Then the runtime processes go.
   */
  async shutdown(): Promise<void> {
    this.#closing = true;
    const touched = new Set<string>();
    for (const row of this.#timeline.active()) {
      // One still waiting for its turn is left for its lane, which ends it as interrupted by the
      // restart: then the user can send it again from the row.
      if (row.status === "queued") continue;
      if (this.#stopRow(row).length > 0) touched.add(row.conversationId);
    }
    const drained = Promise.all([...this.#chains.values()]);
    await settlesWithin(drained, this.#stopGraceMs);
    for (const id of this.#timeline.failInterrupted(RESTART_TEXT))
      touched.add(id);
    if (touched.size > 0) this.#changed([...touched]);
    await this.#sessions.closeAll();
  }
}

/**
 * Whether the promise settles within `ms`: how long a shutdown waits for what is under way
 * (here, and for the runs of tasks in `tasks/runner.ts`) before it goes on.
 */
export async function settlesWithin(
  promise: Promise<unknown>,
  ms: number,
): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<false>((resolve) => {
    timer = setTimeout(resolve, ms, false);
  });
  try {
    return await Promise.race([promise.then(() => true as const), late]);
  } finally {
    clearTimeout(timer);
  }
}
