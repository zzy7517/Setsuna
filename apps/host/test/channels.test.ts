/**
 * A channel hears an allowed sender and writes their words into the group, drops anyone else,
 * and sends an agent's reply back. The platform itself is a fake: the parsers are tested on
 * the payloads the real ones hand over.
 */
import {
  discordInbound,
  dingtalkInbound,
  slackInbound,
  telegramInbound,
} from "../src/channels/parse";
import { ChannelService } from "../src/channels/service";
import { ChannelsStore } from "../src/channels/store";
import type { Inbound } from "../src/channels/parse";
import type { ChannelSession } from "../src/channels/telegram";
import { applyMigrations, loadMigrations, openDatabase } from "../src/db";
import { messageOf, Store } from "../src/store";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { dirname, join } from "node:path";

const migrationsDir = join(
  dirname(fileURLToPath(import.meta.url)),
  "../src/migrations",
);

function world() {
  const db = openDatabase(":memory:");
  applyMigrations(db, loadMigrations(migrationsDir));
  const sent: { text: string; clientId: string; senderId: string }[] = [];
  const replies: { to: string; text: string }[] = [];
  const store = new ChannelsStore(new Store(db), () => 1_700_000_000_000);
  const box: { service?: ChannelService } = {};
  let session: ChannelSession = {
    poll: (_cursor, signal) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener(
          "abort",
          () => reject(new DOMException("aborted", "AbortError")),
          { once: true },
        );
      }),
    close() {},
  };
  const service = new ChannelService({
    store,
    engine: {
      conversation: () =>
        ({
          id: "group-1",
          archived: false,
        }) as never,
      message: (id) =>
        id === "root"
          ? ({
              id: "root",
              conversationId: "group-1",
              data: {
                channel: {
                  channelId: box.service?.list()[0]?.id ?? "",
                  platform: "telegram",
                  senderId: "9",
                  senderName: "Ada",
                  replyTo: "9",
                },
              },
            } as never)
          : undefined,
      send: async (input) => {
        sent.push({
          text: input.text,
          clientId: input.clientId,
          senderId: input.channel.senderId,
        });
        return { message: { id: "root" } as never };
      },
    },
    warn: () => undefined,
    changed: () => undefined,
    open: () => session,
    send: async (_channel, replyTo, text) => {
      replies.push({ to: replyTo, text });
    },
  });
  box.service = service;
  return {
    service,
    sent,
    replies,
    use(next: ChannelSession) {
      session = next;
    },
  };
}

describe("channel payloads", () => {
  it("reads a Telegram private message and skips a group", () => {
    const parsed = telegramInbound({
      ok: true,
      result: [
        {
          update_id: 4,
          message: {
            text: "hi",
            from: { id: 9, first_name: "Ada" },
            chat: { id: 9, type: "private" },
          },
        },
        {
          update_id: 5,
          message: {
            text: "nope",
            from: { id: 9, first_name: "Ada" },
            chat: { id: -100, type: "group" },
          },
        },
      ],
    });
    expect(parsed?.cursor).toBe("6");
    expect(parsed?.messages).toEqual([
      {
        id: "4",
        cursor: "5",
        senderId: "9",
        senderName: "Ada",
        text: "hi",
        replyTo: "9",
      },
    ]);
  });

  it("reads a Discord direct message and skips a server message", () => {
    expect(
      discordInbound({
        t: "MESSAGE_CREATE",
        d: {
          id: "1",
          channel_id: "c",
          content: "hi",
          author: { id: "u", username: "ada" },
        },
      })?.senderId,
    ).toBe("u");
    expect(
      discordInbound({
        t: "MESSAGE_CREATE",
        d: {
          id: "2",
          channel_id: "c",
          guild_id: "g",
          content: "hi",
          author: { id: "u", username: "ada" },
        },
      }),
    ).toBeUndefined();
  });

  it("reads a DingTalk robot text and acks the frame", () => {
    const read = dingtalkInbound({
      type: "CALLBACK",
      headers: { messageId: "m", topic: "/v1.0/im/bot/messages/get" },
      data: JSON.stringify({
        msgId: "mid",
        msgtype: "text",
        senderStaffId: "staff",
        senderNick: "Ada",
        sessionWebhook:
          "https://oapi.dingtalk.com/robot/sendBySession?session=1",
        text: { content: "hi" },
      }),
    });
    expect(read?.ack).toMatchObject({ code: 200 });
    expect(read?.message?.replyTo).toContain("sendBySession");
    expect(read?.message?.senderId).toBe("staff");
  });

  it("reads a Slack direct message and acks the envelope", () => {
    const read = slackInbound({
      type: "events_api",
      envelope_id: "e1",
      payload: {
        event: {
          type: "message",
          channel: "D1",
          channel_type: "im",
          user: "U1",
          text: "hi",
          ts: "1.2",
        },
      },
    });
    expect(read?.ack).toEqual({ envelope_id: "e1" });
    expect(read?.message?.senderId).toBe("U1");
  });
});

describe("channels", () => {
  it("writes an allowed sender into the group and drops anyone else", async () => {
    const { service, sent, use } = world();
    const inbound: Inbound[] = [
      {
        id: "1",
        cursor: "1",
        senderId: "9",
        senderName: "Ada",
        text: "hello",
        replyTo: "9",
      },
      {
        id: "2",
        cursor: "2",
        senderId: "3",
        senderName: "Bea",
        text: "no",
        replyTo: "3",
      },
    ];
    let waiting: (() => void) | undefined;
    use({
      poll: (_cursor, signal) =>
        new Promise((resolve, reject) => {
          if (inbound.length > 0) {
            resolve({
              messages: inbound.splice(0, inbound.length),
              cursor: "2",
            });
            return;
          }
          signal.addEventListener(
            "abort",
            () => reject(new DOMException("aborted", "AbortError")),
            { once: true },
          );
          waiting = () => resolve({ messages: [], cursor: "2" });
        }),
      close() {
        waiting?.();
      },
    });
    const channel = service.add({
      platform: "telegram",
      name: "Ada's bot",
      conversationId: "group-1",
      token: "secret-token",
      allowedSenders: ["9"],
      enabled: true,
    });
    expect(channel.tokenSet).toBe(true);
    expect(JSON.stringify(channel)).not.toContain("secret-token");
    await until(() => sent.length === 1);
    expect(sent[0]?.text).toContain("[telegram] Ada (9)");
    expect(sent[0]?.text).toContain("> hello");
    expect(service.list()[0]?.droppedCount).toBe(1);
    service.stop();
  });

  it("refuses to turn on with nobody to hear", () => {
    const { service } = world();
    expect(() =>
      service.add({
        platform: "discord",
        name: "bot",
        conversationId: "group-1",
        token: "t",
        allowedSenders: [],
        enabled: true,
      }),
    ).toThrow(/at least one sender/);
  });

  it("sends an agent's reply back to the person it answers", async () => {
    const { service, replies } = world();
    const channel = service.add({
      platform: "telegram",
      name: "Ada's bot",
      conversationId: "group-1",
      token: "t",
      allowedSenders: ["9"],
      enabled: true,
      mirror: true,
    });
    service.deliver(
      {
        id: "reply",
        status: "done",
        author: "agent",
        text: "on it",
        rootMessageId: "root",
        conversationId: "group-1",
      } as never,
      { id: "group-1" } as never,
    );
    await until(() => replies.length === 1);
    expect(replies[0]).toEqual({ to: "9", text: "on it" });
    expect(channel.mirror).toBe(true);
  });
});

function until(ready: () => boolean): Promise<void> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const look = (): void => {
      if (ready()) resolve();
      else if (Date.now() - started > 1000)
        reject(new Error(messageOf("timed out")));
      else setTimeout(look, 10);
    };
    look();
  });
}
