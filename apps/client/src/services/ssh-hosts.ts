import type { FlowMachine, SshHostView } from "@eta/client-contracts";
import { WireError } from "@eta/client-contracts/wire";
import { localizedText } from "../i18n";
import { follow, useHost } from "./host";
import { problemText } from "./problem-text";

/**
 * The SSH hosts the host has (`sshHosts.list`, sent with its `hello`): a computer reached with
 * `ssh`, whose folders can be walked and added as projects. None for a host without
 * `sshHosts.add`, which is how a page knows not to offer them.
 */
export function useSshHosts(): () => SshHostView[] {
  const host = useHost();
  follow(() => (host.can("sshHosts.add") ? "sshHosts" : undefined));
  return () => host.list<SshHostView>("sshHosts");
}

/**
 * An SSH host as the places flow lists it (`flow.ts`): a machine of the kind `ssh`, always
 * reachable as far as the list knows (a connection is tried when a folder is asked for), and
 * one the host can browse.
 */
export const flowMachineOf = (host: SshHostView): FlowMachine => ({
  id: host.machineId,
  name: host.name,
  kind: "ssh",
  status: "online",
  browse: true,
});

/** What a person types for a host, read as orca's form reads it (`ssh-target-draft.ts`). */
export interface SshTarget {
  host: string;
  username?: string;
  port?: number;
}

/**
 * `server`, `user@server`, `user@server:2222`, `ssh://user@server:2222/`, an IPv6 address in
 * brackets: the host, the user when one is said, the port when one is said. Null when nothing
 * is typed or no port that is one came with it; what was typed is then sent as it is, for the
 * host to refuse in its own words. After orca's `parseSshHostInput` and
 * `applyParsedSshHostInput` (MIT; see VENDORED.md): a user and a port typed with the host fill
 * the fields that were left as they were.
 */
export function parseSshTarget(raw: string): SshTarget | null {
  const input = raw.trim();
  if (input === "") return null;
  let rest = input;
  let username: string | undefined;
  if (/^ssh:\/\//i.test(input)) {
    try {
      const url = new URL(input);
      if (url.protocol !== "ssh:" || !url.hostname) return null;
      const port = url.port === "" ? undefined : Number(url.port);
      if (port !== undefined && !Number.isInteger(port)) return null;
      return {
        host: url.hostname.replace(/^\[|\]$/g, ""),
        ...(url.username === ""
          ? {}
          : { username: decodeURIComponent(url.username) }),
        ...(port === undefined ? {} : { port }),
      };
    } catch {
      return null;
    }
  }
  const at = rest.lastIndexOf("@");
  if (at > 0) {
    username = rest.slice(0, at).trim();
    rest = rest.slice(at + 1).trim();
  }
  const match = rest.match(/^(\[[^\]]+\]|[^:]+)(?::(\d+))?$/);
  if (match === null) return null;
  const host = match[1]!.replace(/^\[|\]$/g, "");
  const port = match[2] === undefined ? undefined : Number(match[2]);
  if (port !== undefined && !(port >= 1 && port <= 65535)) return null;
  return {
    host,
    ...(username === undefined || username === "" ? {} : { username }),
    ...(port === undefined ? {} : { port }),
  };
}

/** `user@host:port`, the port left out when it is the usual one. */
export function sshAddress(host: SshHostView): string {
  const who = host.username ? `${host.username}@` : "";
  return `${who}${host.host}${host.port === 22 ? "" : `:${host.port}`}`;
}

/** The host a machine is, when it is one of these (a project's or a place's `machineId`). */
export function sshHostOf(
  hosts: readonly SshHostView[],
  machineId: string | null | undefined,
): SshHostView | undefined {
  return machineId === null || machineId === undefined
    ? undefined
    : hosts.find((one) => one.machineId === machineId);
}

/** What the last connection said: `untested`, `ok`, or `failed`. */
export type SshTestTone = "untested" | "ok" | "failed";

/** What the last connection said, as a row's status lane shows it. */
export function sshTestStatus(host: SshHostView): {
  label: string;
  tone: SshTestTone;
  at: number | undefined;
} {
  const test = host.lastTest;
  if (test === null)
    return {
      label: localizedText("Not tested", "未测试"),
      tone: "untested",
      at: undefined,
    };
  return test.ok
    ? { label: localizedText("Connected", "已连接"), tone: "ok", at: test.at }
    : {
        label: localizedText("Failed", "连接失败"),
        tone: "failed",
        at: test.at,
      };
}

/**
 * Why the host refused an SSH host, in the user's words: by the code it sent, each is said in
 * the interface's language; a connection's failure is the host's own two sentences (English).
 * A host not taken (`host_invalid`) is the host's own sentence too: it says which field, and
 * what is wrong with it (a space or a control character in the user or the jump host, a proxy
 * command beside a jump host), as no field of the form is marked.
 */
export function sshFailure(problem: unknown): string {
  const code = problem instanceof WireError ? problem.problem?.code : undefined;
  switch (code) {
    case "host_required":
      return localizedText(
        "Enter a host name or an ssh config alias.",
        "请输入主机名或 ssh config 里的别名。",
      );
    case "port_invalid":
      return localizedText(
        "The port is a number from 1 to 65535.",
        "端口是 1 到 65535 之间的数字。",
      );
    case "identity_invalid":
      return localizedText(
        "The identity file is an absolute path.",
        "identity file 要写绝对路径。",
      );
    case "identity_missing":
      return localizedText(
        "There is no file at that path on this machine.",
        "这台机器上没有这个文件。",
      );
    case "host_exists":
      return localizedText(
        "Another SSH host reaches that computer, port and user already.",
        "已经有一台 SSH 主机用的是这个地址、端口和用户。",
      );
    case "unknown_alias":
      return localizedText(
        "~/.ssh/config has no host with that alias.",
        "~/.ssh/config 里没有这个别名。",
      );
    case "config_unresolved":
      return localizedText(
        "ssh could not read its configuration for that alias.",
        "ssh 读不出这个别名的配置。",
      );
    default:
      // A connection that did not hold (`ssh_failed`), a host that is not there, a project on a
      // host: the host's own sentence, written for a page to show.
      return problemText(problem);
  }
}
