/**
 * What a message a channel wrote carries in `data.channel`. The reply that answers it is sent
 * back to `replyTo`, which is the platform's address for that direct chat.
 */
import type { ChannelPlatform } from "@eta/client-contracts";

export interface ChannelMark {
  channelId: string;
  platform: ChannelPlatform;
  senderId: string;
  senderName: string;
  replyTo: string;
}

export function channelMark(data: unknown): ChannelMark | undefined {
  if (typeof data !== "object" || data === null) return undefined;
  const mark = (data as { channel?: unknown }).channel;
  if (typeof mark !== "object" || mark === null) return undefined;
  const row = mark as Partial<ChannelMark>;
  if (
    typeof row.channelId !== "string" ||
    typeof row.platform !== "string" ||
    typeof row.senderId !== "string" ||
    typeof row.senderName !== "string" ||
    typeof row.replyTo !== "string"
  )
    return undefined;
  return row as ChannelMark;
}

/** The line the conversation shows: who wrote it, then their words, each quoted. */
export function inboundText(mark: ChannelMark, text: string): string {
  const body = text
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");
  return `[${mark.platform}] ${mark.senderName} (${mark.senderId})\n${body}`;
}
