/**
 * Channels: a chat-platform account whose direct messages are written into one group.
 *
 * `channels` publishes `list`. A channel is one platform account, one conversation, the senders
 * it listens to, and an on/off switch. The token stays on the host: a view says only whether one
 * is set (`tokenSet`).
 *
 * Only people on `allowedSenders` are heard. A message from anybody else is dropped and counted.
 * Only a direct chat is read. A message that is let in is written into the conversation as the
 * user, so the steward is woken, and its text names who sent it. While `mirror` is on, an agent's
 * reply in that conversation is sent back to the person who wrote the message it answers.
 */

export const CHANNEL_PLATFORMS = [
  "telegram",
  "discord",
  "dingtalk",
  "slack",
] as const;
export type ChannelPlatform = (typeof CHANNEL_PLATFORMS)[number];

/**
 * Where a channel stands.
 * - `connecting`: enabled, and has not read from the platform yet.
 * - `connected`: reading.
 * - `needs_reauth`: the platform refused the token. Not retried until `update` brings a new one.
 * - `error`: the last attempt failed; it tries again on its own.
 * - `target_unavailable`: the conversation is missing or archived. Messages wait until it is rebound.
 * - `disabled`: switched off.
 */
export type ChannelStatus =
  | "connecting"
  | "connected"
  | "needs_reauth"
  | "error"
  | "target_unavailable"
  | "disabled";

export interface ChannelView {
  id: string;
  platform: ChannelPlatform;
  name: string;
  conversationId: string;
  /** Platform ids of the senders who are heard. Never empty while enabled. */
  allowedSenders: string[];
  /** An agent's reply goes back to the person whose message it answers. */
  mirror: boolean;
  enabled: boolean;
  /** A token is saved. Its value is never in a view. */
  tokenSet: boolean;
  status: ChannelStatus;
  lastMessageAt: number | null;
  /** The last failure, with the token removed; null while there is none. */
  lastError: string | null;
  /** Messages from senders not on the list, dropped since the channel was made. */
  droppedCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface ChannelsSections {
  list: ChannelView[];
}

export const CHANNEL_ACTIONS = [
  "add",
  "update",
  "remove",
  "setEnabled",
] as const;
export type ChannelAction = (typeof CHANNEL_ACTIONS)[number];

export interface ChannelArgs {
  /**
   * Off unless `enabled` is true, which needs a non-empty `allowedSenders` and a conversation
   * that exists and is not archived. `token` is the bot token. DingTalk and Slack also take
   * `appKey` (the app key, or Slack's app-level token).
   */
  add: {
    platform: ChannelPlatform;
    name: string;
    conversationId: string;
    token: string;
    appKey?: string;
    allowedSenders: string[];
    mirror?: boolean;
    enabled?: boolean;
  };
  /** Only what is given changes. A new `token` clears `needs_reauth`. */
  update: {
    channelId: string;
    name?: string;
    conversationId?: string;
    token?: string;
    appKey?: string;
    allowedSenders?: string[];
    mirror?: boolean;
    enabled?: boolean;
  };
  remove: { channelId: string };
  setEnabled: { channelId: string; enabled: boolean };
}

export interface ChannelResults {
  add: { channel: ChannelView };
  update: { channel: ChannelView };
  remove: { channelId: string };
  setEnabled: { channel: ChannelView };
}
