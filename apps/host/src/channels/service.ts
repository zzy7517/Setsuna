/**
 * A channel reads one platform account and writes what an allowed sender said into one
 * conversation, then sends the agent's reply back while mirroring is on.
 *
 * The loop is the one eta's channels use (0xfe-project/eta, MIT): poll, decide who is heard,
 * remember the read position, and back off when the platform fails. A pushing platform waits
 * inside `poll` the same way Telegram's long poll does.
 */
import { createHash } from "node:crypto";
import type { ChannelPlatform, ChannelView } from "@eta/client-contracts";
import type { ConversationRecord, MessageRecord } from "../conversations/store";
import type { Engine } from "../conversations/engine";
import { messageOf } from "../store";
import { Refusal } from "../wire";
import { openDingtalk, sendDingtalk } from "./dingtalk";
import { openDiscord, sendDiscord } from "./discord";
import { inboundText, channelMark, type ChannelMark } from "./mark";
import { ChannelAuthError, TargetUnavailable, type Inbound } from "./parse";
import { openSlack, sendSlack } from "./slack";
import {
  ChannelsStore,
  isPlatform,
  sendersOf,
  viewOf,
  type ChannelRecord,
} from "./store";
import { openTelegram, sendTelegram, type ChannelSession } from "./telegram";

export interface ChannelEngine {
  send(input: {
    conversationId: string;
    text: string;
    clientId: string;
    channel: ChannelMark;
  }): Promise<{ message: MessageRecord }>;
  message(id: string): MessageRecord | undefined;
  conversation(id: string): ConversationRecord | undefined;
}

const NEEDS_APP_KEY = new Set<ChannelPlatform>(["dingtalk", "slack"]);

export class ChannelService {
  readonly #store: ChannelsStore;
  readonly #engine: ChannelEngine;
  readonly #warn: (message: string) => void;
  readonly #changed: () => void;
  readonly #open: typeof openOf;
  readonly #sendBack: typeof sendOf;
  readonly #loops = new Map<string, AbortController>();

  constructor(deps: {
    store: ChannelsStore;
    engine: ChannelEngine;
    warn: (message: string) => void;
    changed: () => void;
    /** A test speaks for the platform. Absent, each platform speaks for itself. */
    open?: typeof openOf;
    send?: typeof sendOf;
  }) {
    this.#store = deps.store;
    this.#engine = deps.engine;
    this.#warn = deps.warn;
    this.#changed = deps.changed;
    this.#open = deps.open ?? openOf;
    this.#sendBack = deps.send ?? sendOf;
  }

  list(): ChannelView[] {
    return this.#store.list().map(viewOf);
  }

  start(): void {
    for (const channel of this.#store.list())
      if (channel.enabled) this.#arm(channel.id);
  }

  stop(): void {
    for (const id of [...this.#loops.keys()]) this.#disarm(id);
  }

  add(input: {
    platform: string;
    name: string;
    conversationId: string;
    token: string;
    appKey?: string | undefined;
    allowedSenders: readonly string[];
    mirror?: boolean | undefined;
    enabled?: boolean | undefined;
  }): ChannelView {
    if (!isPlatform(input.platform))
      throw new Refusal(
        "bad_platform",
        "this chat platform is not one of the ones this host speaks",
      );
    const name = input.name.trim();
    if (name === "") throw new Refusal("bad_name", "a channel needs a name");
    this.#conversation(input.conversationId);
    const token = input.token.trim();
    if (token === "")
      throw new Refusal("bad_token", "a channel needs its token");
    const appKey = input.appKey?.trim() || null;
    if (NEEDS_APP_KEY.has(input.platform) && (appKey === null || appKey === ""))
      throw new Refusal(
        "bad_app_key",
        input.platform === "dingtalk"
          ? "DingTalk needs an app key as well as the app secret"
          : "Slack needs an app-level token as well as the bot token",
      );
    const allowedSenders = sendersOf(input.allowedSenders);
    const enabled = input.enabled ?? false;
    if (enabled && allowedSenders.length === 0)
      throw new Refusal(
        "no_senders",
        "a channel that is on needs at least one sender it will hear",
      );
    const record = this.#store.add({
      platform: input.platform,
      name,
      conversationId: input.conversationId,
      allowedSenders,
      enabled,
      token,
      appKey,
      mirror: input.mirror ?? true,
      status: enabled ? "connecting" : "disabled",
    });
    if (enabled) this.#arm(record.id);
    this.#changed();
    return viewOf(record);
  }

  update(input: {
    channelId: string;
    name?: string | undefined;
    conversationId?: string | undefined;
    token?: string | undefined;
    appKey?: string | undefined;
    allowedSenders?: readonly string[] | undefined;
    mirror?: boolean | undefined;
    enabled?: boolean | undefined;
  }): ChannelView {
    const current = this.#require(input.channelId);
    if (input.conversationId !== undefined)
      this.#conversation(input.conversationId);
    const allowedSenders =
      input.allowedSenders === undefined
        ? current.allowedSenders
        : sendersOf(input.allowedSenders);
    const enabled = input.enabled ?? current.enabled;
    if (enabled && allowedSenders.length === 0)
      throw new Refusal(
        "no_senders",
        "a channel that is on needs at least one sender it will hear",
      );
    const token = input.token?.trim();
    const appKey = input.appKey?.trim();
    const nextKey = appKey === undefined ? current.appKey : appKey || null;
    if (
      NEEDS_APP_KEY.has(current.platform) &&
      (nextKey === null || nextKey === "")
    )
      throw new Refusal(
        "bad_app_key",
        current.platform === "dingtalk"
          ? "DingTalk needs an app key as well as the app secret"
          : "Slack needs an app-level token as well as the bot token",
      );
    this.#store.update(current.id, {
      ...(input.name === undefined
        ? {}
        : { name: input.name.trim() || current.name }),
      ...(input.conversationId === undefined
        ? {}
        : { conversationId: input.conversationId }),
      allowedSenders,
      enabled,
      ...(token === undefined || token === ""
        ? {}
        : { token, lastError: null }),
      ...(appKey === undefined ? {} : { appKey: appKey || null }),
      ...(input.mirror === undefined ? {} : { mirror: input.mirror }),
      status: enabled ? "connecting" : "disabled",
      ...(token === undefined || token === "" ? {} : { cursor: null }),
    });
    this.#disarm(current.id);
    if (enabled) this.#arm(current.id);
    this.#changed();
    return viewOf(this.#store.get(current.id)!);
  }

  remove(channelId: string): void {
    this.#require(channelId);
    this.#disarm(channelId);
    this.#store.remove(channelId);
    this.#changed();
  }

  setEnabled(channelId: string, enabled: boolean): ChannelView {
    return this.update({ channelId, enabled });
  }

  /** An agent's reply, sent back to the person whose message it answers. */
  deliver(reply: MessageRecord, conversation: ConversationRecord): void {
    if (reply.status !== "done" || reply.author !== "agent") return;
    const text = reply.text.trim();
    if (text === "" || reply.rootMessageId === null) return;
    const root = this.#engine.message(reply.rootMessageId);
    const mark = root === undefined ? undefined : channelMark(root.data);
    if (mark === undefined || root?.conversationId !== conversation.id) return;
    const channel = this.#store.get(mark.channelId);
    if (channel === undefined || !channel.mirror || !channel.enabled) return;
    void this.#send(channel, mark.replyTo, text);
  }

  #require(id: string): ChannelRecord {
    const channel = this.#store.get(id);
    if (channel === undefined)
      throw new Refusal("no_channel", "there is no channel with that id");
    return channel;
  }

  #conversation(id: string): void {
    const conversation = this.#engine.conversation(id);
    if (conversation === undefined || conversation.archived)
      throw new Refusal(
        "no_conversation",
        "that conversation is not there, or it is archived",
      );
  }

  #arm(id: string): void {
    this.#disarm(id);
    const controller = new AbortController();
    this.#loops.set(id, controller);
    void this.#loop(id, controller.signal);
  }

  #disarm(id: string): void {
    this.#loops.get(id)?.abort();
    this.#loops.delete(id);
  }

  async #loop(id: string, signal: AbortSignal): Promise<void> {
    let delay = 2_000;
    while (!signal.aborted) {
      const channel = this.#store.get(id);
      if (channel === undefined || !channel.enabled) return;
      try {
        await this.#read(channel, signal);
        delay = 2_000;
      } catch (error) {
        if (signal.aborted || isAbort(error)) return;
        if (error instanceof ChannelAuthError) {
          this.#store.update(id, {
            status: "needs_reauth",
            lastError: "the platform refused the token",
          });
          this.#changed();
          return;
        }
        if (error instanceof TargetUnavailable) {
          this.#store.update(id, {
            status: "target_unavailable",
            lastError: error.message,
          });
          this.#changed();
          return;
        }
        const said = scrub(messageOf(error), channel.token, channel.appKey);
        this.#warn(`[channels] ${channel.name}: ${said}`);
        this.#store.update(id, { status: "error", lastError: said });
        this.#changed();
        await sleep(delay, signal);
        delay = Math.min(delay * 2, 60_000);
      }
    }
  }

  async #read(channel: ChannelRecord, signal: AbortSignal): Promise<void> {
    this.#store.update(channel.id, { status: "connecting", lastError: null });
    this.#changed();
    const session = await this.#open(channel, signal);
    this.#store.update(channel.id, { status: "connected", lastError: null });
    this.#changed();
    try {
      let cursor = this.#store.get(channel.id)?.cursor ?? null;
      while (!signal.aborted) {
        const polled = await session.poll(cursor, signal);
        for (const message of polled.messages) {
          await this.#accept(channel.id, message);
          cursor = message.cursor;
          this.#store.setCursor(channel.id, cursor);
        }
        if (polled.messages.length === 0 && polled.cursor !== "") {
          cursor = polled.cursor;
          this.#store.setCursor(channel.id, cursor);
        }
      }
    } finally {
      session.close();
    }
  }

  async #accept(channelId: string, message: Inbound): Promise<void> {
    const channel = this.#store.get(channelId);
    if (channel === undefined || !channel.enabled) return;
    if (!channel.allowedSenders.includes(message.senderId)) {
      this.#store.dropped(channelId);
      this.#changed();
      return;
    }
    const conversation = this.#engine.conversation(channel.conversationId);
    if (conversation === undefined || conversation.archived)
      throw new TargetUnavailable();
    const mark: ChannelMark = {
      channelId,
      platform: channel.platform,
      senderId: message.senderId,
      senderName: message.senderName,
      replyTo: message.replyTo,
    };
    await this.#engine.send({
      conversationId: conversation.id,
      text: inboundText(mark, message.text),
      clientId: clientId(channelId, message.id),
      channel: mark,
    });
    this.#store.heard(channelId);
    this.#changed();
  }

  async #send(
    channel: ChannelRecord,
    replyTo: string,
    text: string,
  ): Promise<void> {
    try {
      await this.#sendBack(channel, replyTo, text);
    } catch (error) {
      const said = scrub(messageOf(error), channel.token, channel.appKey);
      this.#warn(`[channels] ${channel.name} could not answer: ${said}`);
      this.#store.update(channel.id, { lastError: said });
      this.#changed();
    }
  }
}

function openOf(
  channel: ChannelRecord,
  signal: AbortSignal,
): Promise<ChannelSession> | ChannelSession {
  switch (channel.platform) {
    case "telegram":
      return openTelegram(channel, signal);
    case "discord":
      return openDiscord(channel, signal);
    case "dingtalk":
      return openDingtalk(channel, signal);
    case "slack":
      return openSlack(channel, signal);
  }
}

function sendOf(
  channel: ChannelRecord,
  replyTo: string,
  text: string,
): Promise<void> {
  switch (channel.platform) {
    case "telegram":
      return sendTelegram(channel, replyTo, text);
    case "discord":
      return sendDiscord(channel, replyTo, text);
    case "dingtalk":
      return sendDingtalk(channel, replyTo, text);
    case "slack":
      return sendSlack(channel, replyTo, text);
  }
}

function clientId(channelId: string, messageId: string): string {
  const raw = `ch:${channelId}:${messageId}`;
  if (raw.length <= 128) return raw;
  return `ch:${createHash("sha256").update(raw).digest("hex").slice(0, 40)}`;
}

function scrub(text: string, token: string, appKey: string | null): string {
  let out = text;
  if (token !== "") out = out.split(token).join("…");
  if (appKey !== null && appKey !== "") out = out.split(appKey).join("…");
  return out;
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
}
