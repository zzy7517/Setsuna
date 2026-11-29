/*
 * Why a connection to an SSH host failed, in words, and what to do about it.
 *
 * The kinds are orca's (stablyai/orca, MIT, at the commit in `scripts/vendor/ORCA_COMMIT`; its
 * notice is kept whole in `scripts/vendor/orca-LICENSE`): the table of
 * `src/main/ssh/connection/ssh-connect-failure-next-step.ts` (host key, sign-in, refused, name,
 * unreachable, timeout), and the patterns `ssh-reconnect-error-classification.ts` reads ssh's
 * own words by (`isAuthError`, and the network fragments). Changed: there is no passphrase of
 * orca's to ask for here (a key's passphrase is the agent's), so that kind is folded into the
 * sign-in one; what ssh says is OpenSSH's stderr rather than ssh2's errors, so OpenSSH's own
 * sentences are what is read, and a key ssh could not load is the sign-in's too; and the
 * sentences are this host's, written for a page to show (`SshFailure`): one line, no code, no
 * path at the start, under 240 characters.
 */
import type { SshFailure, SshFailureKind } from "@eta/client-contracts";
import { Refusal } from "../wire";

/**
 * A host that could not be reached, as a call says it: the code a page knows (`ssh_failed`),
 * the sentence and the step as the message and the detail, and the failure whole.
 */
export class SshRefused extends Refusal {
  readonly failure: SshFailure;
  constructor(failure: SshFailure) {
    const detail = `${failure.text} ${failure.next}`;
    super("ssh_failed", detail, { detail, kind: failure.kind });
    this.failure = failure;
  }
}

/** The step to take for each kind, as the host says it. */
const NEXT: Record<SshFailureKind, string> = {
  "host-key":
    "Run ssh to this host once in a terminal, check the key it shows, and try again.",
  auth: "Check the user name and the key; load an encrypted key with ssh-add, then try again.",
  refused:
    "Check the host name and the port, and that the SSH server is running on the host.",
  "host-name":
    "Check the name and this computer's network connection, then try again.",
  unreachable: "Check the network or the VPN, then try again.",
  timeout:
    "Check that the host is reachable from this computer (network, VPN, firewall), then try again.",
  other:
    "Run ssh to this host in a terminal to see what it says, then try again.",
};

/** What happened, for each kind. */
const TEXT: Record<SshFailureKind, string> = {
  "host-key":
    "The host's key is not in your known_hosts file, or it has changed, so the connection was stopped before signing in.",
  auth: "The host did not accept a key: the user name may be wrong, the key may not be allowed there, or it is not loaded in the ssh agent.",
  refused:
    "Nothing answered at that address: the host name or the port may be wrong, or no SSH server is running there.",
  "host-name": "The host name could not be looked up.",
  unreachable: "There is no network route to the host.",
  timeout: "The connection did not finish in time.",
  other: "The SSH connection failed.",
};

/** The failure when ssh itself could not be run: there is none on this machine. */
export const NO_SSH: SshFailure = {
  kind: "other",
  text: "The ssh program is not on this machine, so no SSH host can be reached.",
  next: "Install the OpenSSH client tools, then try again.",
};

/** The failure when the host stopped waiting: the command ran longer than it is given. */
export const TOO_SLOW: SshFailure = {
  kind: "timeout",
  text: TEXT.timeout,
  next: NEXT.timeout,
};

/** The failure when a command said more than a command may: it was stopped. */
export const TOO_MUCH: SshFailure = {
  kind: "other",
  text: "The host said more than could be read, so it was stopped.",
  next: "Open a folder with fewer entries in it, then try again.",
};

/** The failure when the host answered, but not with where its home directory is. */
export const UNREADABLE: SshFailure = {
  kind: "other",
  text: "The host answered, but not with where its home directory is.",
  next: "Check that a command run over ssh on the host prints its home directory, then try again.",
};

export const failureOf = (kind: SshFailureKind): SshFailure => ({
  kind,
  text: TEXT[kind],
  next: NEXT[kind],
});

/**
 * What ssh said, sorted into a kind. Its own sentences are matched, not codes: the order is the
 * one a person would rule them out in (the host's key, then who is asking, then where it is).
 */
export function classify(stderr: string): SshFailure {
  return failureOf(classifyKind(stderr));
}

export function classifyKind(stderr: string): SshFailureKind {
  const text = stderr.toLowerCase();
  if (
    /host key verification failed|host key for .+ has changed|no \S+ host key is known|remote host identification has changed|offending \S+ key/.test(
      text,
    )
  )
    return "host-key";
  if (
    // A key ssh could not load, or one it is not allowed to offer. "Permission denied" counts
    // only as ssh says it of a sign-in (orca's `isAuthError`): with the ways it offered in
    // brackets, or asking to try again; a proxy command of the user's may print the same words.
    /permission denied(?:, please try again\.?| \([^)]*(?:publickey|password|keyboard-interactive|gssapi|hostbased)[^)]*\))|all configured authentication methods failed|authentication failed|too many authentication failures|no more authentication methods|no supported authentication methods|load key .*: (?:invalid format|permission denied)|sign_and_send_pubkey/.test(
      text,
    )
  )
    return "auth";
  if (/connection refused|econnrefused/.test(text)) return "refused";
  if (
    /could not resolve hostname|name or service not known|nodename nor servname|temporary failure in name resolution|no address associated with hostname|enotfound|eai_again/.test(
      text,
    )
  )
    return "host-name";
  if (
    /no route to host|network is unreachable|ehostunreach|enetunreach|network is down|host is down/.test(
      text,
    )
  )
    return "unreachable";
  if (/connection timed out|operation timed out|timed out|etimedout/.test(text))
    return "timeout";
  return "other";
}
