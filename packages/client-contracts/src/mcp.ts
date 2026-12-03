/**
 * The `mcp` target: the MCP servers of every agent on the primary, as the settings page sees them.
 *
 * One section, `list`: for each agent and each source its servers come from (the user's
 * a plugin, the user's `~/.eta/mcp.json`, a project's `.mcp.json`), the server's name, how it is reached, whether it is
 * connected, how many tools it has, its last error and, for an OAuth server, whether anyone has
 * signed in. Credentials never leave the host: a sign-in is a URL to open and a redirect URL to
 * hand back.
 */

export type McpTransport = "stdio" | "http" | "sse";
export type McpLifecycleKind = "lazy" | "keep-alive" | "lazy-keep-alive";
export type McpConnectionState =
  | "connected"
  | "cached"
  | "not-connected"
  | "failed"
  | "needs-auth"
  | "disabled";
/** `none`: the server needs no sign-in; `needs_login`: it does, and nobody has (or it expired). */
export type McpAuthState = "none" | "signed_in" | "needs_login";

export interface McpServerView {
  agentId: string;
  agentName: string;
  server: string;
  /** Where the server is declared: `plugin:<plugin>`, `~/.eta/mcp.json` or `.mcp.json`. */
  source: string;
  transport: McpTransport;
  lifecycle: McpLifecycleKind;
  state: McpConnectionState;
  toolCount: number;
  /** The last error, while there is one. */
  error: string | null;
  auth: McpAuthState;
  /**
   * Set on a plugin's server that a later source declares again by name: it is replaced whole
   * (none of its url, headers or auth is used), never connects and has nothing to act on. `source`
   * is where the server that is used comes from, `name` its name.
   */
  overriddenBy: { source: string; name: string } | null;
  /** On the server that is used instead of a plugin's: that plugin's source, `plugin:<plugin>`. */
  overrides: string | null;
}

/** Names a server the way the list does: an agent's server of that name. */
export interface McpServerRef {
  agentId: string;
  server: string;
}

export interface McpResults {
  connect: { ok: boolean; message: string | null };
  reconnect: { ok: boolean; message: string | null };
  login: { pendingId: string; authorizationUrl: string };
  completeLogin: { ok: true };
  logout: Record<string, never>;
}
