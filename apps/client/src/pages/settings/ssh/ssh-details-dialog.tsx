import type { SshHostResults, SshHostView } from "@eta/client-contracts";
import { cleanup, effect, Scroll, signal, View } from "nsh";
import { colors, dialogWidth, Label, Modal, row } from "../../../components";
import { ListSkeleton } from "../../../components/loading-skeleton";
import { control, space, weight } from "../../../components/tokens";
import { uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { Callout, CopyButton } from "../../../ui";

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
 * the computer once connected, and the last of what the host kept of its dealings with the
 * host, to read when bringing it up failed. Nothing is done from here.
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
          <Fact label={uiText("sshDetailsVersion")} value={remote()?.version} />
          <Fact
            label={uiText("sshDetailsNode")}
            value={remote()?.nodeVersion}
          />
          <Fact
            label={uiText("sshDetailsArch")}
            value={
              remote()
                ? [
                    remote()!.platform,
                    remote()!.arch,
                    remote()!.libc ?? undefined,
                  ]
                    .filter(Boolean)
                    .join(" · ")
                : undefined
            }
          />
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
