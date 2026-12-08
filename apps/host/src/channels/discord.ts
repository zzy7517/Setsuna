/**
 * Discord: the Gateway for direct messages, REST to answer them.
 *
 * One intent, `DIRECT_MESSAGES`. A direct message's content is given without the privileged
 * Message Content intent. A server message (it has `guild_id`) is left out. A close of 4004 is
 * a token the platform refused.
 *
 * The shape of the session follows eta's channel adapter (0xfe-project/eta, MIT): a push
 * platform queues, and `poll` waits on the queue.
 */
import type { ChannelRecord } from "./store";
import { platformFetch } from "./http";
import {
  ChannelAuthError,
  ChannelError,
  discordInbound,
  outboundText,
} from "./parse";
import { pushSession } from "./socket";
import type { ChannelSession } from "./telegram";

const API = "https://discord.com/api/v10";
/** DIRECT_MESSAGES. */
const INTENT = 1 << 12;

export function openDiscord(
  channel: ChannelRecord,
  signal: AbortSignal,
): Promise<ChannelSession> {
  return pushSession(
    (onFrame, live, die) => connect(channel.token, onFrame, live, die),
    discordInbound,
    signal,
  );
}

export async function sendDiscord(
  channel: ChannelRecord,
  replyTo: string,
  text: string,
): Promise<void> {
  await platformFetch(
    `${API}/channels/${encodeURIComponent(replyTo)}/messages`,
    {
      method: "POST",
      headers: {
        authorization: `Bot ${channel.token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ content: outboundText(text) }),
    },
    channel.token,
  );
}

async function connect(
  token: string,
  onFrame: (frame: unknown) => void,
  signal: AbortSignal,
  die: (error: Error) => void,
): Promise<{ close(): void }> {
  const gateway = await platformFetch(
    `${API}/gateway`,
    { headers: { authorization: `Bot ${token}` }, signal },
    token,
  );
  const url = (gateway as { url?: unknown }).url;
  if (typeof url !== "string")
    throw new ChannelError("Discord did not give a gateway");
  const ws = new WebSocket(`${url}?v=10&encoding=json`);
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let sequence: number | null = null;
  const stop = (): void => {
    if (heartbeat !== undefined) clearInterval(heartbeat);
    heartbeat = undefined;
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
      fail(new ChannelError("Discord's gateway closed")),
    );
    ws.addEventListener("close", (event) => {
      if (event.code === 4004) fail(new ChannelAuthError());
      else fail(new ChannelError("Discord's gateway closed"));
    });
    ws.addEventListener("message", (event) => {
      let frame: { op?: number; t?: string; s?: number | null; d?: unknown };
      try {
        frame = JSON.parse(String(event.data)) as typeof frame;
      } catch {
        return;
      }
      if (typeof frame.s === "number") sequence = frame.s;
      if (frame.op === 10) {
        const interval = (frame.d as { heartbeat_interval?: unknown })
          ?.heartbeat_interval;
        if (typeof interval === "number") {
          heartbeat = setInterval(() => {
            if (ws.readyState === WebSocket.OPEN)
              ws.send(JSON.stringify({ op: 1, d: sequence }));
          }, interval);
        }
        ws.send(
          JSON.stringify({
            op: 2,
            d: {
              token,
              intents: INTENT,
              properties: {
                os: process.platform,
                browser: "yuki",
                device: "yuki",
              },
            },
          }),
        );
        ready = true;
        resolve({ close: stop });
        return;
      }
      if (frame.op === 0) onFrame(frame);
      // Invalid Session is transient: reconnect. A refused token is close code 4004.
      if (frame.op === 9)
        fail(new ChannelError("Discord's session was invalidated"));
    });
  });
}
