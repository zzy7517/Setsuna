/**
 * DingTalk's stream: the host opens the platform's WebSocket, so no public address is needed.
 * A robot text message carries a `sessionWebhook` that answers that one chat.
 */
import type { ChannelRecord } from "./store";
import { platformFetch } from "./http";
import { ChannelError, dingtalkInbound, outboundText } from "./parse";
import { pushSession } from "./socket";
import type { ChannelSession } from "./telegram";

const OPEN = "https://api.dingtalk.com/v1.0/gateway/connections/open";
const TOPIC = "/v1.0/im/bot/messages/get";

export function openDingtalk(
  channel: ChannelRecord,
  signal: AbortSignal,
): Promise<ChannelSession> {
  return pushSession(
    (onFrame, live, die) => connect(channel, onFrame, live, die),
    (frame) => dingtalkInbound(frame)?.message,
    signal,
  );
}

export async function sendDingtalk(
  _channel: ChannelRecord,
  replyTo: string,
  text: string,
): Promise<void> {
  if (!replyTo.startsWith("https://"))
    throw new ChannelError("DingTalk did not give an address to answer at");
  await platformFetch(
    replyTo,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        msgtype: "text",
        text: { content: outboundText(text) },
      }),
    },
    "",
  );
}

async function connect(
  channel: ChannelRecord,
  onFrame: (frame: unknown) => void,
  signal: AbortSignal,
  die: (error: Error) => void,
): Promise<{ close(): void }> {
  if (channel.appKey === null || channel.appKey === "")
    throw new ChannelError("DingTalk needs an app key and an app secret");
  const opened = await platformFetch(
    OPEN,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal,
      body: JSON.stringify({
        clientId: channel.appKey,
        clientSecret: channel.token,
        subscriptions: [{ type: "CALLBACK", topic: TOPIC }],
        ua: "yuki",
      }),
    },
    channel.token,
  );
  const endpoint = (opened as { endpoint?: unknown }).endpoint;
  const ticket = (opened as { ticket?: unknown }).ticket;
  if (typeof endpoint !== "string" || typeof ticket !== "string")
    throw new ChannelError("DingTalk did not give a stream");
  const ws = new WebSocket(`${endpoint}?ticket=${encodeURIComponent(ticket)}`);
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
      fail(new ChannelError("DingTalk's stream closed")),
    );
    ws.addEventListener("open", () => {
      ready = true;
      resolve({ close: stop });
    });
    ws.addEventListener("close", () =>
      fail(new ChannelError("DingTalk's stream closed")),
    );
    ws.addEventListener("message", (event) => {
      let frame: unknown;
      try {
        frame = JSON.parse(String(event.data));
      } catch {
        return;
      }
      const read = dingtalkInbound(frame);
      if (read !== undefined && ws.readyState === WebSocket.OPEN)
        ws.send(JSON.stringify(read.ack));
      if (read?.message !== undefined) onFrame(frame);
    });
  });
}
