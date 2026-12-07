/**
 * One request to a platform. The token never goes into the error: a URL that carries it
 * (Telegram's) would otherwise be the message a log keeps.
 */
import { ChannelAuthError, ChannelError } from "./parse";

export async function platformFetch(
  url: string,
  init: RequestInit,
  token: string,
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch {
    throw new ChannelError("the platform could not be reached");
  }
  if (response.status === 401 || response.status === 403)
    throw new ChannelAuthError();
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = undefined;
  }
  if (!response.ok)
    throw new ChannelError(`the platform answered ${response.status}`);
  if (told(body, token)) throw new ChannelAuthError();
  return body;
}

function told(body: unknown, token: string): boolean {
  const description = (
    body as { description?: unknown; error?: unknown } | null
  )?.description;
  const error = (body as { ok?: unknown; error?: unknown } | null)?.error;
  if (typeof description === "string" && /unauthorized/i.test(description))
    return true;
  if (body && token !== "" && JSON.stringify(body).includes(token)) return true;
  return error === "invalid_auth" || error === "not_authed";
}
