/**
 * Telegram: long-poll `getUpdates` for private messages, and `sendMessage` back.
 * The bot token is a path segment, so a failure never quotes the URL.
 */
import type { ChannelRecord } from "./store";
import { platformFetch } from "./http";
import {
  ChannelError,
  telegramInbound,
  type Inbound,
  outboundText,
} from "./parse";

export interface ChannelSession {
  poll(
    cursor: string | null,
    signal: AbortSignal,
  ): Promise<{
    messages: Inbound[];
    cursor: string;
  }>;
  close(): void;
}

const root = (token: string): string =>
  `https://api.telegram.org/bot${encodeURIComponent(token)}`;

export function openTelegram(
  channel: ChannelRecord,
  signal: AbortSignal,
): ChannelSession {
  return {
    async poll(cursor) {
      const offset =
        cursor === null || cursor === "" ? "" : `&offset=${cursor}`;
      const body = await platformFetch(
        `${root(channel.token)}/getUpdates?timeout=25${offset}`,
        { signal },
        channel.token,
      );
      const parsed = telegramInbound(body);
      if (parsed === undefined)
        throw new ChannelError("Telegram did not answer with updates");
      return {
        messages: parsed.messages,
        cursor: parsed.cursor === "" ? (cursor ?? "") : parsed.cursor,
      };
    },
    close() {
      // The poll's fetch ends when the service aborts `signal`.
      void signal;
    },
  };
}

export async function sendTelegram(
  channel: ChannelRecord,
  replyTo: string,
  text: string,
): Promise<void> {
  await platformFetch(
    `${root(channel.token)}/sendMessage`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chat_id: replyTo,
        text: outboundText(text),
      }),
    },
    channel.token,
  );
}
