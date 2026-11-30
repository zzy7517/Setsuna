import type {
  SshHostResults,
  SshHostView,
  SshRemoteSession,
} from "@eta/client-contracts";
import { cleanup, effect, Scroll, signal, View } from "nsh";
import {
  Button,
  colors,
  dialogWidth,
  Label,
  Modal,
  row,
} from "../../../components";
import { ListSkeleton } from "../../../components/loading-skeleton";
import { control, space, weight } from "../../../components/tokens";
import { formatLocale, uiText } from "../../../i18n";
import { clock, useHost } from "../../../services/host";
import { machineRefusal, runtimeName } from "../../../services/machine-refusal";
import { problemText } from "../../../services/problem-text";
import { sshUp } from "../../../services/ssh-hosts";
import { Callout, CopyButton, dotSize, StatusDot } from "../../../ui";

/** The log's box scrolls within this. */
const logHeight = 224;
/** What a fact is called, before what it says. */
const factWidth = 72;

/** A fact of the host, as a line: what it is, muted, then what it says. */
function Fact(props: { label: string; value: string | undefined }) {
  return (
    <View style={{ ...row, gap: space[12], alignItems: "flex-start" }}>
      <Label
        variant="small"
        tone="muted"
        style={{ width: factWidth, flexShrink: 0 }}
      >
        {props.label}
      </Label>
      <Label variant="small" tone="mutedInk" style={{ flex: 1 }}>
        {props.value ?? uiText("sshUnknown")}
      </Label>
    </View>
  );
}

/**
 * The program's build as a fact says it: a digest is named by its first characters, as the
 * host's log names it; anything else (a version) as it is.
 */
const shortDigest = (value: string | undefined): string | undefined =>
  value && /^[0-9a-f]{40,}$/.test(value) ? value.slice(0, 7) : value;

/** When a session started: the time alone for today, the day before it for any other. */
function startedAt(at: number) {
  const date = new Date(at);
  const time = clock(at);
  return date.toDateString() === new Date().toDateString()
    ? time
    : `${date.toLocaleDateString(formatLocale(), { month: "short", day: "numeric" })} ${time}`;
}

/**
 * A session the remote program has on the computer: what runs, in which folder, since when, and
 * whether it still does; one still running can be ended from here.
 */
function SessionRow(props: {
  item: SshRemoteSession;
  canStop: boolean;
  stopping: boolean;
  onStop: () => void;
}) {
  const c = colors();
  const live = () => props.item.live;
  return (
    <View style={{ gap: space[2] }}>
      <View style={{ ...row, alignItems: "center", gap: space[8] }}>
        <StatusDot color={live() ? c().green : c().muted} />
        <Label
          variant="small"
          tone="mutedInk"
          weight={weight.strong}
          lines={1}
          style={{ flexShrink: 1 }}
        >
          {runtimeName(props.item.runtimeId)}
        </Label>
        <Label variant="small" tone="muted">
          {live() ? uiText("sshSessionRunning") : uiText("sshSessionEnded")}
        </Label>
        <View style={{ flex: 1 }} />
        <If when={live() && props.canStop}>
          <Button
            label={uiText("sshSessionStop")}
            tone="ghost"
            size={control.sm}
            busy={props.stopping}
            onPress={props.onStop}
          />
        </If>
      </View>
      {/* When it started, then where it works: the folder is what gives way on a narrow screen. */}
      <View
        style={{
          ...row,
          alignItems: "center",
          gap: space[8],
          paddingLeft: dotSize + space[8],
        }}
      >
        <Label variant="small" tone="muted">
          {uiText("sshSessionStarted", {
            time: startedAt(props.item.startedAt),
          })}
        </Label>
        <Label variant="caption" mono tone="muted" lines={1}>
          {where(props.item.cwd)}
        </Label>
      </View>
    </View>
  );
}

/**
 * Where a session works, as people tell sessions apart by it: a task's worktree is a long path
 * whose last part is the task; that last part is what is shown of it.
 */
const where = (cwd: string): string =>
  cwd.length > 40 ? `…/${cwd.slice(cwd.lastIndexOf("/") + 1)}` : cwd;

/** A machine's own name for its system, which it writes lowercase ("linux", "darwin"), as a name. */
const capitalized = (word: string): string =>
  word.charAt(0).toUpperCase() + word.slice(1);

/** What the system a host said it has is called, as people name the two usual ones. */
const systemOf = (os: string | null): string | undefined =>
  os === null
    ? undefined
    : os === "linux"
      ? "Linux"
      : os === "darwin"
        ? "macOS"
        : os;

/**
 * A host's Details (after orca's): what the program on the computer said of itself and of
 * the computer once connected, the sessions it has there (a running one can be ended from
 * here, where the host can end it), and the last of what the host kept of its dealings with
 * the host, to read when bringing it up failed.
 */
export function SshDetailsDialog(props: {
  item: SshHostView;
  phone: boolean;
  onClose: () => void;
}) {
  const host = useHost();
  const c = colors();
  const phone = () => props.phone;
  /** What the host kept: undefined while it is asked for, null when it is not this host's to give. */
  const kept = signal<SshHostResults["details"] | null | undefined>(undefined);
  const remote = () =>
    kept()?.host.connection?.remote ?? props.item.connection?.remote;
  const info = () => kept()?.host ?? props.item;
  const log = () => kept()?.log ?? "";
  /** The sessions the remote program has on the computer: undefined while asked for (or not this host's to give), null when it could not be asked. */
  const sessions = signal<SshRemoteSession[] | null | undefined>(undefined);
  /** The session being ended, if any; why the last ending failed, if it did. */
  const stopping = signal<string | undefined>(undefined);
  const stopFailure = signal<string | undefined>(undefined);
  /** Bumped to ask for the sessions again (a session the machine no longer has). */
  const askedAgain = signal(0);
  /** Whether the ended ones are listed under the running ones: they pile up on a machine used a while. */
  const showEnded = signal(false);
  const running = () => (sessions() ?? []).filter((one) => one.live);
  // Newest first, so that one just ended is the first of them.
  const ended = () =>
    (sessions() ?? [])
      .filter((one) => !one.live)
      .sort((a, b) => b.startedAt - a.startedAt);
  // Only a connected host can be asked, as a place on that computer is.
  const listsSessions = () =>
    host.can("sshHosts.sessions") && sshUp(props.item);
  let alive = true;
  cleanup(() => {
    alive = false;
  });
  effect(() => {
    if (!host.can("sshHosts.details")) {
      kept.set(null);
      return;
    }
    const id = props.item.id;
    let current = true;
    cleanup(() => {
      current = false;
    });
    host
      .call<SshHostResults["details"]>("sshHosts", "details", { hostId: id })
      .then(
        (value) => {
          if (current && alive) kept.set(value);
        },
        () => {
          if (current && alive) kept.set(null);
        },
      );
  });
  effect(() => {
    askedAgain();
    if (!listsSessions()) {
      sessions.set(undefined);
      stopFailure.set(undefined);
      return;
    }
    const id = props.item.id;
    let current = true;
    cleanup(() => {
      current = false;
    });
    // Not the failure of an ending: it stays said while the list is asked for again.
    sessions.set(undefined);
    host
      .call<SshHostResults["sessions"]>("sshHosts", "sessions", { hostId: id })
      .then(
        (value) => {
          if (current && alive) sessions.set(value.sessions);
        },
        () => {
          if (current && alive) sessions.set(null);
        },
      );
  });
  /** Ends a session there; it is then shown as ended, as the host will list it. */
  async function stop(one: SshRemoteSession) {
    if (stopping()) return;
    stopping.set(one.sessionId);
    stopFailure.set(undefined);
    try {
      await host.call<SshHostResults["stopSession"]>(
        "sshHosts",
        "stopSession",
        {
          hostId: props.item.id,
          sessionId: one.sessionId,
        },
      );
      sessions.update(
        (all) =>
          all?.map((item) =>
            item.sessionId === one.sessionId ? { ...item, live: false } : item,
          ) ?? all,
      );
      // Seen as ended, where it went: the ended ones are listed from then on.
      showEnded.set(true);
    } catch (problem) {
      stopFailure.set(problemText(problem, host.names));
      // One the machine no longer has is gone from the list too: asked for again, as it stands.
      if (machineRefusal(problem)?.code === "unknown_session")
        askedAgain.update((count) => count + 1);
    } finally {
      stopping.set(undefined);
    }
  }
  return (
    <Modal
      title={uiText("sshDetailsTitle", { name: props.item.name })}
      phone={phone()}
      sheet={phone()}
      plainSheetHeader={phone()}
      overPhoneNavigation={phone()}
      compact={!phone()}
      width={phone() ? undefined : dialogWidth.lg}
      modalFocus={!phone()}
      onClose={props.onClose}
    >
      {/* Sized by what it holds: the facts, and the log up to its own bound (a dialog that
          always stood 440 tall would be mostly empty for a host with nothing in its log). */}
      <View>
        <View
          style={{
            padding: space[16],
            gap: space[12],
          }}
        >
          <Fact
            label={uiText("sshDetailsSystem")}
            value={systemOf(info().os)}
          />
          <Fact
            label={uiText("sshDetailsHome")}
            value={info().home ?? undefined}
          />
          <Fact
            label={uiText("sshDetailsVersion")}
            value={shortDigest(remote()?.version)}
          />
          <Fact
            label={uiText("sshDetailsNode")}
            value={remote()?.nodeVersion}
          />
          <Fact
            label={uiText("sshDetailsArch")}
            value={
              remote()
                ? [
                    capitalized(remote()!.platform),
                    remote()!.arch,
                    remote()!.libc ?? undefined,
                  ]
                    .filter(Boolean)
                    .join(" · ")
                : undefined
            }
          />
          <If when={listsSessions()}>
            <Label variant="small" tone="muted" weight={weight.strong}>
              {uiText("sshDetailsSessions")}
            </Label>
            <If when={sessions() === undefined}>
              <ListSkeleton label={uiText("sshDetailsSessions")} />
            </If>
            <If when={sessions() === null}>
              <Label variant="small" tone="muted">
                {uiText("sshSessionsUnavailable")}
              </Label>
            </If>
            <If when={sessions()?.length === 0 ? true : undefined}>
              <Label variant="small" tone="muted">
                {uiText("sshSessionsNone")}
              </Label>
            </If>
            <Each of={running()} key={(one) => one.sessionId}>
              {(one) => (
                <SessionRow
                  item={one()}
                  canStop={host.can("sshHosts.stopSession")}
                  stopping={stopping() === one().sessionId}
                  onStop={() => void stop(one())}
                />
              )}
            </Each>
            <If when={ended().length > 0 ? true : undefined}>
              <Button
                label={uiText(
                  showEnded() ? "sshSessionsHideEnded" : "sshSessionsShowEnded",
                  { count: ended().length },
                )}
                tone="ghost"
                size={control.sm}
                style={{ alignSelf: "flex-start" }}
                onPress={() => showEnded.set(!showEnded())}
              />
            </If>
            <If when={showEnded() ? true : undefined}>
              <Each of={ended()} key={(one) => one.sessionId}>
                {(one) => (
                  <SessionRow
                    item={one()}
                    canStop={false}
                    stopping={false}
                    onStop={() => {}}
                  />
                )}
              </Each>
            </If>
            <If when={stopFailure()}>
              {(text) => (
                <Callout
                  tone="danger"
                  inline
                  title={uiText("sshSessionStopFailed")}
                  description={text()}
                />
              )}
            </If>
          </If>
          <If when={kept() === undefined}>
            <ListSkeleton label={uiText("sshDetailsLog")} />
          </If>
          <If when={kept() !== undefined}>
            <View style={{ ...row, alignItems: "center", gap: space[8] }}>
              <Label
                variant="small"
                tone="muted"
                weight={weight.strong}
                style={{ flex: 1 }}
              >
                {uiText("sshDetailsLog")}
              </Label>
              <If when={log() !== ""}>
                <CopyButton
                  value={() => log()}
                  label={uiText("sshCopyLog")}
                  iconOnly
                  tone="ghost"
                  size={control.sm}
                />
              </If>
            </View>
            <If when={kept() === null}>
              <Callout
                tone="neutral"
                inline
                title={uiText("loadFailedUnsupported")}
              />
            </If>
            <If when={kept() !== null && log() === ""}>
              <Label variant="small" tone="muted">
                {uiText("sshDetailsNoLog")}
              </Label>
            </If>
            <If when={log() !== ""}>
              <View
                style={{
                  borderWidth: 1,
                  borderColor: c().border,
                  backgroundColor: c().surface,
                }}
              >
                <Scroll style={{ maxHeight: logHeight }} scrollbar={false}>
                  <View selectable style={{ padding: space[12] }}>
                    <Label variant="caption" mono>
                      {log().trimEnd()}
                    </Label>
                  </View>
                </Scroll>
              </View>
            </If>
          </If>
        </View>
      </View>
    </Modal>
  );
}
