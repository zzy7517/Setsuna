/**
 * Slack socket mode: an app-level token opens the socket, a bot token posts the reply.
 * Only a direct message is read. The socket acks every envelope so Slack does not resend it.
 */
import type { ChannelRecord } from "./store";
import { platformFetch } from "./http";
import {
  ChannelAuthError,
  ChannelError,
  outboundText,
  slackInbound,
} from "./parse";
import { pushSession } from "./socket";
import type { ChannelSession } from "./telegram";

export function openSlack(
  channel: ChannelRecord,
  signal: AbortSignal,
): Promise<ChannelSession> {
  return pushSession(
    (onFrame, live, die) => connect(channel, onFrame, live, die),
    (frame) => slackInbound(frame)?.message,
    signal,
  );
}

export async function sendSlack(
  channel: ChannelRecord,
  replyTo: string,
  text: string,
): Promise<void> {
  refuseSlack(
    await platformFetch(
      "https://slack.com/api/chat.postMessage",
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${channel.token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ channel: replyTo, text: outboundText(text) }),
      },
      channel.token,
    ),
  );
}

/**
 * Slack answers HTTP 200 with `{ ok: false, error }` when the call failed. A bad token stops
 * the channel; anything else is a failure the loop can retry.
 */
function refuseSlack(body: unknown): void {
  const read = body as { ok?: unknown; error?: unknown } | null;
  if (read?.ok !== false) return;
  const error = typeof read.error === "string" ? read.error : "";
  if (
    error === "invalid_auth" ||
    error === "not_authed" ||
    error === "token_revoked" ||
    error === "account_inactive" ||
    error === "token_expired"
  )
    throw new ChannelAuthError();
  throw new ChannelError(
    error === ""
      ? "Slack refused the call"
      : `Slack refused the call: ${error}`,
  );
}

async function connect(
  channel: ChannelRecord,
  onFrame: (frame: unknown) => void,
  signal: AbortSignal,
  die: (error: Error) => void,
): Promise<{ close(): void }> {
  if (channel.appKey === null || channel.appKey === "")
    throw new ChannelError("Slack needs an app-level token and a bot token");
  const opened = await platformFetch(
    "https://slack.com/api/apps.connections.open",
    {
      method: "POST",
      headers: { authorization: `Bearer ${channel.appKey}` },
      signal,
    },
    channel.appKey,
  );
  refuseSlack(opened);
  const url = (opened as { ok?: unknown; url?: unknown }).url;
  if ((opened as { ok?: unknown }).ok !== true || typeof url !== "string")
    throw new ChannelError("Slack did not open a socket");
  const ws = new WebSocket(url);
  const stop = (): void => {
    if (
      ws.readyState === WebSocket.OPEN ||
      ws.readyState === WebSocket.CONNECTING
    )
      ws.close();
  };
  signal.addEventListener("abort", stop, { once: true });
  let ready = false;
  return new Promise((resolve, reject) => {
    const fail = (error: Error) => {
      stop();
      if (ready) die(error);
      else reject(error);
    };
    ws.addEventListener("error", () =>
      fail(new ChannelError("Slack's socket closed")),
    );
    ws.addEventListener("open", () => {
      ready = true;
      resolve({ close: stop });
    });
    ws.addEventListener("close", () =>
      fail(new ChannelError("Slack's socket closed")),
    );
    ws.addEventListener("message", (event) => {
      let frame: unknown;
      try {
        frame = JSON.parse(String(event.data));
      } catch {
        return;
      }
      const read = slackInbound(frame);
      if (read?.ack !== undefined && ws.readyState === WebSocket.OPEN)
        ws.send(JSON.stringify(read.ack));
      if (read?.message !== undefined) onFrame(frame);
    });
  });
}
