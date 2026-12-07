/**
 * What each platform's payload is, as a direct message or nothing. The session that fetches
 * (`telegram.ts` and the sockets) asks these; a test can too, without a network.
 */

export interface Inbound {
  id: string;
  /** The read position after this message. */
  cursor: string;
  senderId: string;
  senderName: string;
  text: string;
  /** Where a reply to this person goes: a chat id, a channel id, or a one-shot webhook. */
  replyTo: string;
}

export class ChannelAuthError extends Error {
  constructor(message = "the platform refused the token") {
    super(message);
    this.name = "ChannelAuthError";
  }
}

export class ChannelError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ChannelError";
  }
}

/** The conversation the channel writes into is gone or archived. */
export class TargetUnavailable extends Error {
  constructor() {
    super("the conversation this channel writes into is not there");
    this.name = "TargetUnavailable";
  }
}

interface TelegramUpdate {
  update_id?: unknown;
  message?: {
    text?: unknown;
    from?: { id?: unknown; first_name?: unknown; username?: unknown };
    chat?: { id?: unknown; type?: unknown };
  };
}

/** Telegram `getUpdates`: private text messages, and the offset to ask from next. */
export function telegramInbound(
  body: unknown,
): { messages: Inbound[]; cursor: string } | undefined {
  const result = (body as { ok?: unknown; result?: unknown } | null)?.result;
  if (!Array.isArray(result)) return undefined;
  const messages: Inbound[] = [];
  let cursor = "";
  for (const raw of result) {
    const update = raw as TelegramUpdate;
    if (typeof update.update_id !== "number") continue;
    cursor = String(update.update_id + 1);
    const message = update.message;
    if (message?.chat?.type !== "private") continue;
    if (typeof message.text !== "string" || message.text.trim() === "")
      continue;
    const from = message.from;
    const senderId = typeof from?.id === "number" ? String(from.id) : undefined;
    const chatId =
      typeof message.chat?.id === "number"
        ? String(message.chat.id)
        : undefined;
    if (senderId === undefined || chatId === undefined) continue;
    const name =
      typeof from?.first_name === "string" && from.first_name !== ""
        ? from.first_name
        : typeof from?.username === "string"
          ? from.username
          : senderId;
    messages.push({
      id: String(update.update_id),
      cursor,
      senderId,
      senderName: name,
      text: message.text,
      replyTo: chatId,
    });
  }
  return { messages, cursor };
}

interface DiscordMessage {
  id?: unknown;
  channel_id?: unknown;
  guild_id?: unknown;
  content?: unknown;
  author?: { id?: unknown; username?: unknown; bot?: unknown };
}

/** A Discord Gateway dispatch, when it is a person's direct message. */
export function discordInbound(event: unknown): Inbound | undefined {
  const frame = event as { t?: unknown; d?: DiscordMessage };
  if (frame.t !== "MESSAGE_CREATE") return undefined;
  const message = frame.d;
  if (message === undefined || message.guild_id !== undefined) return undefined;
  if (message.author?.bot === true) return undefined;
  if (
    typeof message.id !== "string" ||
    typeof message.channel_id !== "string" ||
    typeof message.author?.id !== "string"
  )
    return undefined;
  const text = typeof message.content === "string" ? message.content : "";
  if (text.trim() === "") return undefined;
  return {
    id: message.id,
    cursor: message.id,
    senderId: message.author.id,
    senderName:
      typeof message.author.username === "string"
        ? message.author.username
        : message.author.id,
    text,
    replyTo: message.channel_id,
  };
}

interface DingMessage {
  msgId?: unknown;
  senderStaffId?: unknown;
  senderId?: unknown;
  senderNick?: unknown;
  sessionWebhook?: unknown;
  text?: { content?: unknown };
  msgtype?: unknown;
}

/** A DingTalk stream frame for a robot text message, and the ack that frame wants. */
export function dingtalkInbound(frame: unknown):
  | {
      message?: Inbound;
      ack: Record<string, unknown>;
    }
  | undefined {
  const row = frame as {
    type?: unknown;
    headers?: { messageId?: unknown; topic?: unknown };
    data?: unknown;
  };
  const messageId = row.headers?.messageId;
  if (typeof messageId !== "string") return undefined;
  const ack = {
    code: 200,
    headers: { contentType: "application/json", messageId },
    message: "OK",
    data: "{}",
  };
  if (row.type !== "CALLBACK") return { ack };
  if (row.headers?.topic !== "/v1.0/im/bot/messages/get") return { ack };
  let data: DingMessage;
  try {
    data = JSON.parse(
      typeof row.data === "string" ? row.data : "",
    ) as DingMessage;
  } catch {
    return { ack };
  }
  if (data.msgtype !== undefined && data.msgtype !== "text") return { ack };
  const text =
    typeof data.text?.content === "string" ? data.text.content.trim() : "";
  const senderId =
    typeof data.senderStaffId === "string" && data.senderStaffId !== ""
      ? data.senderStaffId
      : typeof data.senderId === "string"
        ? data.senderId
        : undefined;
  if (
    text === "" ||
    senderId === undefined ||
    typeof data.msgId !== "string" ||
    typeof data.sessionWebhook !== "string"
  )
    return { ack };
  return {
    ack,
    message: {
      id: data.msgId,
      cursor: data.msgId,
      senderId,
      senderName:
        typeof data.senderNick === "string" && data.senderNick !== ""
          ? data.senderNick
          : senderId,
      text,
      replyTo: data.sessionWebhook,
    },
  };
}

interface SlackEvent {
  type?: unknown;
  channel?: unknown;
  channel_type?: unknown;
  user?: unknown;
  text?: unknown;
  ts?: unknown;
  bot_id?: unknown;
  subtype?: unknown;
}

/** A Slack socket-mode envelope: a direct message, and the ack the socket wants. */
export function slackInbound(frame: unknown):
  | {
      message?: Inbound;
      ack?: { envelope_id: string };
    }
  | undefined {
  const row = frame as {
    type?: unknown;
    envelope_id?: unknown;
    payload?: { event?: SlackEvent };
  };
  if (typeof row.envelope_id !== "string") return undefined;
  const ack = { envelope_id: row.envelope_id };
  const event = row.payload?.event;
  if (row.type !== "events_api" || event?.type !== "message") return { ack };
  if (event.bot_id !== undefined || event.subtype !== undefined) return { ack };
  const direct =
    event.channel_type === "im" ||
    (typeof event.channel === "string" && event.channel.startsWith("D"));
  if (!direct) return { ack };
  if (
    typeof event.user !== "string" ||
    typeof event.channel !== "string" ||
    typeof event.ts !== "string" ||
    typeof event.text !== "string" ||
    event.text.trim() === ""
  )
    return { ack };
  return {
    ack,
    message: {
      id: event.ts,
      cursor: event.ts,
      senderId: event.user,
      senderName: event.user,
      text: event.text,
      replyTo: event.channel,
    },
  };
}

/** A reply, cut to what a chat platform will take in one message. */
export function outboundText(text: string): string {
  const trimmed = text.trim();
  const limit = 1900;
  return trimmed.length <= limit ? trimmed : `${trimmed.slice(0, limit)}…`;
}
