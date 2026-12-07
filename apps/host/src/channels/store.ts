/**
 * The channel rows. The token and the app key stay here: a view never carries them.
 */
import type {
  ChannelPlatform,
  ChannelStatus,
  ChannelView,
} from "@eta/client-contracts";
import { CHANNEL_PLATFORMS } from "@eta/client-contracts";
import { newId, type Store } from "../store";

export interface ChannelRecord {
  id: string;
  platform: ChannelPlatform;
  name: string;
  conversationId: string;
  allowedSenders: string[];
  enabled: boolean;
  token: string;
  appKey: string | null;
  cursor: string | null;
  mirror: boolean;
  status: ChannelStatus;
  lastError: string | null;
  lastMessageAt: number | null;
  droppedCount: number;
  createdAt: number;
  updatedAt: number;
}

interface ChannelRow extends Record<string, unknown> {
  id: string;
  platform: string;
  name: string;
  conversation_id: string;
  allowed_senders: string;
  enabled: number;
  token: string;
  app_key: string | null;
  cursor: string | null;
  mirror: number;
  status: string;
  last_error: string | null;
  last_message_at: number | null;
  dropped_count: number;
  created_at: number;
  updated_at: number;
}

const STATUSES = new Set<ChannelStatus>([
  "connecting",
  "connected",
  "needs_reauth",
  "error",
  "target_unavailable",
  "disabled",
]);

export function isPlatform(value: string): value is ChannelPlatform {
  return (CHANNEL_PLATFORMS as readonly string[]).includes(value);
}

function recordOf(row: ChannelRow): ChannelRecord {
  const senders = JSON.parse(row.allowed_senders) as unknown;
  return {
    id: row.id,
    platform: row.platform as ChannelPlatform,
    name: row.name,
    conversationId: row.conversation_id,
    allowedSenders: Array.isArray(senders)
      ? senders.filter((item) => typeof item === "string")
      : [],
    enabled: row.enabled === 1,
    token: row.token,
    appKey: row.app_key,
    cursor: row.cursor,
    mirror: row.mirror === 1,
    status: STATUSES.has(row.status as ChannelStatus)
      ? (row.status as ChannelStatus)
      : "disabled",
    lastError: row.last_error,
    lastMessageAt: row.last_message_at,
    droppedCount: row.dropped_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function viewOf(record: ChannelRecord): ChannelView {
  return {
    id: record.id,
    platform: record.platform,
    name: record.name,
    conversationId: record.conversationId,
    allowedSenders: record.allowedSenders,
    mirror: record.mirror,
    enabled: record.enabled,
    tokenSet: record.token !== "",
    status: record.status,
    lastMessageAt: record.lastMessageAt,
    lastError: record.lastError,
    droppedCount: record.droppedCount,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

/** Senders as the user typed them: trimmed, unique, blanks dropped. */
export function sendersOf(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const sender = value.trim();
    if (sender === "" || seen.has(sender)) continue;
    seen.add(sender);
    out.push(sender);
  }
  return out;
}

export class ChannelsStore {
  constructor(
    private readonly store: Store,
    private readonly now: () => number,
  ) {}

  list(): ChannelRecord[] {
    return this.store
      .all<ChannelRow>("SELECT * FROM channel ORDER BY created_at")
      .map(recordOf);
  }

  get(id: string): ChannelRecord | undefined {
    const row = this.store.get<ChannelRow>(
      "SELECT * FROM channel WHERE id = ?",
      id,
    );
    return row === undefined ? undefined : recordOf(row);
  }

  add(input: {
    platform: ChannelPlatform;
    name: string;
    conversationId: string;
    allowedSenders: string[];
    enabled: boolean;
    token: string;
    appKey: string | null;
    mirror: boolean;
    status: ChannelStatus;
  }): ChannelRecord {
    const id = newId();
    const now = this.now();
    this.store.run(
      `INSERT INTO channel (
         id, platform, name, conversation_id, allowed_senders, enabled, token, app_key,
         mirror, status, dropped_count, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      id,
      input.platform,
      input.name,
      input.conversationId,
      JSON.stringify(input.allowedSenders),
      input.enabled ? 1 : 0,
      input.token,
      input.appKey,
      input.mirror ? 1 : 0,
      input.status,
      now,
      now,
    );
    return this.get(id)!;
  }

  update(
    id: string,
    patch: {
      name?: string;
      conversationId?: string;
      allowedSenders?: string[];
      enabled?: boolean;
      token?: string;
      appKey?: string | null;
      mirror?: boolean;
      status?: ChannelStatus;
      lastError?: string | null;
      cursor?: string | null;
    },
  ): void {
    const current = this.get(id);
    if (current === undefined) return;
    this.store.run(
      `UPDATE channel SET
         name = ?, conversation_id = ?, allowed_senders = ?, enabled = ?, token = ?,
         app_key = ?, mirror = ?, status = ?, last_error = ?, cursor = ?, updated_at = ?
       WHERE id = ?`,
      patch.name ?? current.name,
      patch.conversationId ?? current.conversationId,
      JSON.stringify(patch.allowedSenders ?? current.allowedSenders),
      (patch.enabled ?? current.enabled) ? 1 : 0,
      patch.token ?? current.token,
      patch.appKey === undefined ? current.appKey : patch.appKey,
      (patch.mirror ?? current.mirror) ? 1 : 0,
      patch.status ?? current.status,
      patch.lastError === undefined ? current.lastError : patch.lastError,
      patch.cursor === undefined ? current.cursor : patch.cursor,
      this.now(),
      id,
    );
  }

  remove(id: string): void {
    this.store.run("DELETE FROM channel WHERE id = ?", id);
  }

  setCursor(id: string, cursor: string): void {
    this.store.run(
      "UPDATE channel SET cursor = ?, updated_at = ? WHERE id = ?",
      cursor,
      this.now(),
      id,
    );
  }

  heard(id: string): void {
    const now = this.now();
    this.store.run(
      "UPDATE channel SET last_message_at = ?, updated_at = ? WHERE id = ?",
      now,
      now,
      id,
    );
  }

  dropped(id: string): void {
    this.store.run(
      "UPDATE channel SET dropped_count = dropped_count + 1, updated_at = ? WHERE id = ?",
      this.now(),
      id,
    );
  }
}
