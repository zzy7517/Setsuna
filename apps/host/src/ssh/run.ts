/*
 * Running ssh: the arguments, the one remote command, and the child process.
 *
 * The way of it is eta's `packages/eta-ssh/src/transport.ts` and orca's
 * `src/main/ssh/system-transport/system-ssh-args.ts` (MIT; see VENDORED.md): one `ssh` child
 * process per command in batch mode, the host's key left to OpenSSH and the user's own
 * `known_hosts`, a connection shared over a control socket. Nothing of either is copied: the
 * arguments are few and written out here, and what ssh is asked is Setsuna's (`ssh/hosts.ts`).
 *
 * The child is started as `git.ts` starts git (`runGit`): an argument array and no shell, in a
 * process group of its own that is stopped whole when its time runs out, with what it may say
 * bounded. What it prints is read in English whatever the machine's language.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import type { SshFailure } from "@eta/client-contracts";
import { classifyKind, failureOf, NO_SSH, TOO_MUCH, TOO_SLOW } from "./failure";

/** How a host is reached: what the record says, everything empty that was not said. */
export interface SshRoute {
  host: string;
  port: number;
  username: string;
  identityFile: string;
  proxyCommand: string;
  jumpHost: string;
}

export interface SshOptions {
  /** The ssh program; the system's `ssh` unless a test hands in a scripted one. */
  program?: string | undefined;
  /** Arguments before every other, as a test gives a config file and a `known_hosts` of their own. */
  args?: readonly string[] | undefined;
  /** Where the control sockets go (the host's data directory); left out, connections are not shared. */
  socketDir?: string | undefined;
  /** How long a command has; a test gives less than the minute a person would wait for. */
  runMs?: number | undefined;
  /** How long all the `ssh -G` of one call may take together (an import's, the picker's); a test gives less. */
  resolveMs?: number | undefined;
}

/** How long a command on a host has; `ssh -G` gets less. */
export const RUN_MS = 20_000;
export const CONFIG_MS = 5_000;
/** How long all the `ssh -G` of one call may take together: past it, what is not known is left unknown. */
export const RESOLVE_MS = 10_000;
/** The most a command may say, on each of its streams, before it is stopped. */
const MAX_STDOUT = 1024 * 1024;
const MAX_STDERR = 64 * 1024;
/** OpenSSH's own, kept for as long after the last client is gone. */
const CONTROL_PERSIST = 60;
/** A Unix socket's path is short: 108 bytes on Linux, 104 on macOS, of which ssh's own suffix takes some. */
const SOCKET_PATH_MAX = (process.platform === "darwin" ? 104 : 108) - 18;

/**
 * The arguments every call has. Nothing may prompt: a missing key or an unknown host is an error
 * to read, never a question waiting for a terminal. The host's key is the user's own
 * `known_hosts`', and nothing is ever written to it: an unknown host fails, and ssh is not told
 * to learn the host's other keys either.
 *
 * A connection here only reads a directory, so what the user's config would add to a connection
 * is off: no port forwardings, no agent or X11 to carry over (`ClearAllForwardings`,
 * `ForwardAgent`, `ForwardX11`), and no `LocalCommand` to run on this computer. (orca leaves
 * these to the config: its connection is the user's way of working on the host.)
 */
const FIXED = [
  "-T",
  "-o",
  "BatchMode=yes",
  "-o",
  "StrictHostKeyChecking=yes",
  "-o",
  "UpdateHostKeys=no",
  "-o",
  "ConnectTimeout=10",
  "-o",
  "ServerAliveInterval=15",
  "-o",
  "ServerAliveCountMax=3",
  "-o",
  "ClearAllForwardings=yes",
  "-o",
  "ForwardAgent=no",
  "-o",
  "ForwardX11=no",
  "-o",
  "PermitLocalCommand=no",
] as const;

/** One word for a POSIX shell, whatever is in it. */
export function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

/**
 * The remote command: the script through `sh -c`, as one word for the shell that logs in, so
 * that a login shell of any kind passes it on as it is.
 */
export function remoteCommand(script: string): string {
  return `sh -c ${shellQuote(script)}`;
}

/**
 * The socket a route's connections are shared over, named for the route alone: a host whose
 * port or proxy was changed is not shared with the connection that was made before the change.
 * Null when the path would be too long for a socket: nothing is shared then.
 */
export function controlSocket(
  route: SshRoute,
  socketDir: string,
): string | null {
  // OpenSSH for Windows has no control sockets.
  if (process.platform === "win32") return null;
  const key = createHash("sha256")
    .update(
      JSON.stringify([
        route.host.toLowerCase(),
        route.port,
        route.username.toLowerCase(),
        route.identityFile,
        route.proxyCommand,
        route.jumpHost,
      ]),
    )
    .digest("hex")
    .slice(0, 16);
  const path = `${socketDir}/${key}`;
  return path.length <= SOCKET_PATH_MAX ? path : null;
}

/**
 * The arguments of a connection to `route`: what a test puts first, what every call has, the
 * sharing, then what the record says of the route, then the destination. What is empty is not
 * said: `ProxyCommand=none` on the command line would silence a proxy the config names. With no
 * socket of the host's own to share over, none of the user's is used either (`-S none`, as orca
 * does): left to the config, its `ControlMaster` and `ControlPath` would take a connection of
 * this host's into a master of the user's own, kept where the user keeps it.
 */
export function sshArgs(
  route: SshRoute,
  options: SshOptions & { explicit?: boolean } = {},
  socket: string | null = options.socketDir === undefined
    ? null
    : controlSocket(route, options.socketDir),
): string[] {
  const args = [...(options.args ?? []), ...FIXED];
  if (socket !== null) {
    args.push("-o", "ControlMaster=auto", "-o", `ControlPath=${socket}`);
    args.push("-o", `ControlPersist=${CONTROL_PERSIST}`);
  } else {
    args.push("-S", "none");
  }
  if (options.explicit !== false) {
    if (route.port !== 22) args.push("-p", String(route.port));
    if (route.username !== "") args.push("-l", route.username);
    if (route.identityFile !== "") args.push("-i", route.identityFile);
    if (route.jumpHost !== "") args.push("-J", route.jumpHost);
    if (route.proxyCommand !== "")
      args.push("-o", `ProxyCommand=${route.proxyCommand}`);
  }
  // `--`: a host that reads like an option is still the destination.
  args.push("--", route.host);
  return args;
}

/** `ssh -G <alias>`: prints the effective config and leaves, connecting to nothing. */
export function configArgs(alias: string, options: SshOptions): string[] {
  return [...(options.args ?? []), "-G", "--", alias];
}

/** What a run ended in, when it is not an answer. */
export type SshTrouble =
  /** The program is not there. */
  | { kind: "no_ssh" }
  /** Stopped: its time ran out. */
  | { kind: "timeout" }
  /** Stopped: it said more than a command may. */
  | { kind: "output" };

export interface SshRun {
  code: number;
  stdout: string;
  stderr: string;
}

/** The error a run that did not finish throws (`kind` says which of `SshTrouble`). */
export interface SshRunError extends Error {
  kind: SshTrouble["kind"];
}

/** ssh failed to connect or to sign in: its own exit status for that is 255. */
export const CONNECTION_FAILED = 255;

/**
 * The failure of a run that did not answer 0: a connection that did not hold or a sign-in that
 * was refused (exit 255) by what ssh said, a command that did not run by why it did not.
 */
export function failureOfRun(error: SshRunError | SshRun): SshFailure {
  if ("kind" in error) {
    if (error.kind === "no_ssh") return NO_SSH;
    if (error.kind === "output") return TOO_MUCH;
    return TOO_SLOW;
  }
  return failureOf(classifyKind(error.stderr));
}

/**
 * Run ssh with `args`; what it printed when it ends, however it ended. It has `limit`
 * milliseconds and may say so much: past either, it and whatever it started are stopped, and the
 * error's `kind` says which (`SshTrouble`). A program that is not there is `no_ssh` too.
 */
export function runSsh(
  program: string,
  args: readonly string[],
  limit = RUN_MS,
): Promise<SshRun> {
  return new Promise((resolve, reject) => {
    const child = spawn(program, [...args], {
      env: sshEnv(),
      stdio: ["ignore", "pipe", "pipe"],
      // On POSIX its own process group, so that a stop takes what it started too.
      detached: process.platform !== "win32",
    });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let outSize = 0;
    let errSize = 0;
    let ended = false;
    child.stdout.on("data", (chunk: Buffer) => {
      outSize += chunk.length;
      if (outSize <= MAX_STDOUT) out.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      errSize += chunk.length;
      if (errSize <= MAX_STDERR) err.push(chunk);
    });
    const fail = (kind: SshTrouble["kind"], message: string): void => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      stop(child);
      const error = new Error(message) as SshRunError;
      error.kind = kind;
      reject(error);
    };
    const timer = setTimeout(() => {
      fail("timeout", `ssh did not answer in ${limit} ms`);
    }, limit);
    child.on("error", (error: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      ended = true;
      const trouble = new Error(error.message) as SshRunError;
      trouble.kind = "no_ssh";
      reject(trouble);
    });
    child.on("close", (code) => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      if (outSize > MAX_STDOUT) {
        reject(
          Object.assign(new Error("the command said more than a command may"), {
            kind: "output",
          }) as SshRunError,
        );
      } else
        resolve({
          code: code ?? -1,
          stdout: Buffer.concat(out).toString("utf8"),
          stderr: Buffer.concat(err).toString("utf8"),
        });
    });
  });
}

/** ssh and whatever it started, stopped: the whole process group on POSIX, ssh alone on Windows (as `git.ts`). */
function stop(child: ChildProcess): void {
  if (child.pid === undefined) return;
  if (process.platform !== "win32") {
    try {
      process.kill(-child.pid, "SIGKILL");
      return;
    } catch {
      // The group is gone already.
    }
  }
  child.kill("SIGKILL");
}

/** ssh's words in English, whatever the machine's language, so what it says can be sorted. */
function sshEnv(): NodeJS.ProcessEnv {
  return { ...process.env, LC_ALL: "C", LANG: "C" };
}
