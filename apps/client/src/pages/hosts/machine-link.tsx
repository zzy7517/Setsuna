import type { SshHostView } from "@eta/client-contracts";
import { View } from "nsh";
import { Button, colors, Icon, Label, row } from "../../components";
import { control, icon, space } from "../../components/tokens";
import { uiText } from "../../i18n";
import { useHost } from "../../services/host";
import { sshUp } from "../../services/ssh-hosts";

/** The link to an SSH machine, for what runs there: down, and getting back or not. */
export interface MachineLink {
  host: SshHostView;
  /** The host is bringing the connection back by itself (its ladder of retries). */
  reconnecting: boolean;
}

/**
 * The link to `machineId` where it is not up: undefined for this computer, for a machine that is
 * not an SSH host's, and for one whose connection stands. What runs on that machine goes on
 * either way (a disconnect interrupts nothing); the page says so where it shows the work.
 */
export function machineLinkOf(
  hosts: readonly SshHostView[],
  machineId: string | null | undefined,
): MachineLink | undefined {
  const one = machineId
    ? hosts.find((host) => host.machineId === machineId)
    : undefined;
  if (!one || sshUp(one)) return undefined;
  return { host: one, reconnecting: one.connection?.status === "reconnecting" };
}

/** What is said of the link, by what goes on there: a task's run, or a conversation's agents. */
export function machineLinkText(
  link: MachineLink,
  what: "run" | "talk",
): string {
  const machine = link.host.name;
  if (link.reconnecting)
    return what === "run"
      ? uiText("linkReconnectingRun", { machine })
      : uiText("linkReconnectingTalk", { machine });
  return what === "run"
    ? uiText("linkDownRun", { machine })
    : uiText("linkDownTalk", { machine });
}

/**
 * The banner over work that goes on behind a link that is down: the machine is named, the work
 * is said to go on, and where the host is not bringing the link back itself there is the way to
 * connect it (the word ssh waits for is asked over the page, as from the host's row).
 */
export function MachineLinkNote(props: {
  link: MachineLink;
  what: "run" | "talk";
}) {
  const host = useHost();
  const c = colors();
  const link = () => props.link;
  return (
    <View
      role="alert"
      style={{
        ...row,
        alignItems: "center",
        paddingVertical: space[8],
        paddingHorizontal: space[16],
        gap: space[8],
        backgroundColor: c().warningFill,
        borderBottomWidth: 1,
        borderColor: c().warning,
      }}
    >
      <Icon name="warning" tone="warningInk" size={icon.md} />
      <Label variant="small" tone="warningInk" style={{ flex: 1 }}>
        {machineLinkText(link(), props.what)}
      </Label>
      <If when={!link().reconnecting && host.can("sshHosts.connect")}>
        <Button
          label={uiText("connect")}
          tone="plain"
          size={control.sm}
          onPress={() =>
            void host.action(() =>
              host.call("sshHosts", "connect", { hostId: link().host.id }),
            )
          }
        />
      </If>
    </View>
  );
}
