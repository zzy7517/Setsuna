import type { SshHostView } from "@eta/client-contracts";
import type { JSX, ViewStyle } from "nsh";
import type { Layout } from "../../components";
import { Popover, Sheet } from "nsh/base";
import { effect, reduceMotion, safeArea, signal, View } from "nsh";
import {
  Button,
  colors,
  focusRing,
  grow,
  Icon,
  Label,
  row,
  SmoothScroll,
} from "../../components";
import { canHover } from "../../components/menu";
import { menuMotion } from "../../components/motion";
import { screenInsets } from "../../components/safe-area";
import { StatusDot } from "../../components/status-dot";
import { showToast } from "../../components/toast";
import {
  control,
  icon,
  opacity,
  shadow,
  space,
  weight,
} from "../../components/tokens";
import { uiText } from "../../i18n";
import { useHost } from "../../services/host";
import {
  sshStatus,
  useSshConnections,
  useSshHosts,
} from "../../services/ssh-hosts";
import { SshHostForm } from "../settings/ssh/ssh-host-form";
import { type HostChoice, isHostChoice, useHostChoices } from "./host-choices";

/** The popup's width: a name, the line under it (a status word and what it is), and Connect beside them. */
const popupWidth = 304;
/** How far the popup's list grows before it scrolls within. */
const popupMaxHeight = 360;
/** A host's row: two lines and the room around them; a finger's on a phone. */
const rowHeight = { popup: 48, sheet: 52 } as const;
/** How much of the screen a phone's sheet may take. */
const sheetMaxHeight = "80%";

/** The selected row's mark: a dot in the slot every row keeps for it. */
function Mark(props: { chosen: () => boolean }) {
  const c = colors();
  return (
    <View
      accessibilityElementsHidden
      style={{
        width: icon.md,
        height: icon.md,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <If when={props.chosen()}>
        <View
          style={{
            width: space[8],
            height: space[8],
            backgroundColor: c().ink,
          }}
        />
      </If>
    </View>
  );
}

/** One host: its name, the line under it, a dot for how it stands, and Connect when it is not up. */
function HostRow(props: {
  choice: HostChoice;
  chosen: boolean;
  sheet: boolean;
  onConnect: (host: SshHostView) => void;
  onSelect: () => void;
}) {
  const c = colors();
  const closed = () => props.choice.closed !== undefined;
  const connectable = () =>
    props.choice.closed === "not connected" && !props.choice.settling;
  return (
    <View
      role="menuitemradio"
      accessibilityLabel={props.choice.name}
      accessibilityState={{
        checked: props.chosen,
        disabled: closed(),
      }}
      onPress={closed() ? undefined : props.onSelect}
      hoverStyle={closed() ? undefined : { backgroundColor: c().selected }}
      focusVisibleStyle={focusRing(c(), "inset")}
      style={{
        ...row,
        alignItems: "flex-start",
        minHeight: props.sheet ? rowHeight.sheet : rowHeight.popup,
        paddingHorizontal: space[12],
        paddingVertical: space[8],
        gap: space[8],
        backgroundColor: props.chosen ? c().selected : undefined,
        cursor: closed() ? "default" : "pointer",
        // A host not up is dimmed as a closed row is, but for the Connect beside it.
        opacity:
          props.choice.closed === "not connected"
            ? 1
            : closed()
              ? opacity.disabled
              : 1,
      }}
    >
      <Mark chosen={() => props.chosen} />
      <View
        style={{
          ...grow,
          gap: space[2],
          opacity: closed() ? opacity.disabled : 1,
        }}
      >
        <Label variant="small" lines={1} weight={weight.strong}>
          {props.choice.name}
        </Label>
        <View style={{ ...row, gap: space[4] }}>
          <If when={props.choice.tone}>
            {(tone) => <StatusDot color={c()[tone()]} size={space[4]} />}
          </If>
          <Label variant="caption" tone="muted" lines={1}>
            {props.choice.detail}
          </Label>
        </View>
      </View>
      <If when={connectable()}>
        <Button
          label={uiText("connect")}
          tone="plain"
          size={control.sm}
          style={{ alignSelf: "center" }}
          onPress={() => props.onConnect(props.choice.ssh!)}
        />
      </If>
      <If when={props.choice.settling}>
        <Button
          label={uiText("sshConnecting")}
          tone="plain"
          size={control.sm}
          busy
          style={{ alignSelf: "center" }}
          onPress={() => {}}
        />
      </If>
    </View>
  );
}

/**
 * The host a project goes on (after orca's `Project host` submenu): this computer, the
 * machines, and the SSH hosts with how their connections stand. An SSH host that is not up
 * cannot be picked; where the host keeps connections, Connect beside it brings it up, and
 * once it is up it is picked. At the foot, an SSH host can be added without leaving the page
 * the picker is on.
 */
export function HostSelector(props: {
  layout: Layout;
  /** The machine chosen: the primary's id is this computer; nothing is this computer too. */
  value: string | undefined;
  onChange: (machineId: string | undefined) => void;
  triggerStyle?: ViewStyle;
}) {
  const host = useHost();
  const c = colors();
  const choices = useHostChoices();
  const keeps = useSshConnections();
  const sshHosts = useSshHosts();
  const open = signal(false);
  const adding = signal(false);
  /** The SSH host whose connection this picker brought up, to pick it once it is up. */
  const connecting = signal<string | undefined>(undefined);
  const phone = () => props.layout === "phone";
  const thisComputer = () => choices()[0];
  const chosen = () =>
    choices().find((one) => isHostChoice(props.value, one, thisComputer()));
  const rise = () => menuMotion("start", reduceMotion());

  // The host brought up from here: picked once it is up; let go when it failed, saying why.
  let sawItMove = false;
  effect(() => {
    const id = connecting();
    if (!id) return;
    const one = sshHosts().find((entry) => entry.id === id);
    const status = one?.connection?.status;
    if (status === undefined || status === "disconnected") {
      if (sawItMove) connecting.set(undefined);
      return;
    }
    sawItMove = true;
    if (status === "connected") {
      connecting.set(undefined);
      props.onChange(one!.machineId);
      open.set(false);
    } else if (status !== "connecting" && status !== "deploying") {
      connecting.set(undefined);
      const failure = one!.connection?.failure;
      if (failure)
        showToast({
          title: failure.text,
          body: failure.next,
          tone: "red",
        });
    }
  });
  async function connect(one: SshHostView) {
    if (connecting() || !host.can("sshHosts.connect")) return;
    sawItMove = false;
    const result = await host.action(() =>
      host.call("sshHosts", "connect", { hostId: one.id }),
    );
    if (result !== undefined) connecting.set(one.id);
  }
  function select(one: HostChoice) {
    if (one.closed !== undefined) return;
    props.onChange(one.machineId);
    open.set(false);
  }

  const rows = (sheet: boolean): JSX.Element => (
    <>
      <Each of={choices()} key={(one) => one.machineId ?? "this"}>
        {(one) => (
          <HostRow
            choice={one()}
            chosen={isHostChoice(props.value, one(), thisComputer())}
            sheet={sheet}
            onConnect={(ssh) => void connect(ssh)}
            onSelect={() => select(one())}
          />
        )}
      </Each>
      <If when={host.can("sshHosts.add")}>
        <View
          accessibilityElementsHidden
          style={{
            height: 1,
            marginVertical: space[4],
            backgroundColor: c().border,
          }}
        />
        <View
          role="button"
          accessibilityLabel={uiText("sshHostAddRemote")}
          onPress={() => {
            open.set(false);
            adding.set(true);
          }}
          hoverStyle={canHover ? { backgroundColor: c().selected } : undefined}
          focusVisibleStyle={focusRing(c(), "inset")}
          style={{
            ...row,
            alignItems: "flex-start",
            minHeight: sheet ? rowHeight.sheet : rowHeight.popup,
            paddingHorizontal: space[12],
            paddingVertical: space[8],
            gap: space[8],
            cursor: "pointer",
          }}
        >
          <View
            style={{
              width: icon.md,
              height: icon.md,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Icon name="plus" size={icon.sm} tone="muted" />
          </View>
          <View style={{ ...grow, gap: space[2] }}>
            <Label variant="small" lines={1}>
              {uiText("sshHostAddRemote")}
            </Label>
            <Label variant="caption" tone="muted" lines={1}>
              {`${uiText("sshHostAddSsh")} · ${uiText("sshHostAddSshDetail")}`}
            </Label>
          </View>
          <View
            style={{
              width: icon.md,
              height: icon.md,
              alignItems: "center",
              justifyContent: "center",
              alignSelf: "center",
            }}
          >
            <Icon name="right" size={icon.sm} tone="muted" />
          </View>
        </View>
      </If>
    </>
  );

  const surfaceInsets = screenInsets();
  const bottomInset = () => Math.max(safeArea().bottom, surfaceInsets().bottom);
  /** The picker's trigger. A popup's is the pressable and names itself; a sheet's sits nameless in a pressable of its own. */
  const trigger = (pressable: boolean) => (
    <View
      role={pressable ? "button" : undefined}
      accessibilityLabel={pressable ? uiText("sshHostLabel") : undefined}
      accessibilityState={{ expanded: pressable ? open() : undefined }}
      accessibilityValue={
        pressable ? { text: chosen()?.name ?? "" } : undefined
      }
      hoverStyle={canHover ? { borderColor: c().ink } : undefined}
      focusVisibleStyle={focusRing(c())}
      style={{
        ...row,
        // As wide as its name, not as wide as the room it is in.
        alignSelf: "flex-start",
        height: control.lg,
        minWidth: control.lg,
        gap: space[8],
        paddingHorizontal: space[8],
        borderWidth: 1,
        borderColor: c().strong,
        backgroundColor: c().canvas,
        cursor: "pointer",
        ...props.triggerStyle,
      }}
    >
      <Icon name="monitor" size={icon.sm} tone="muted" />
      <Label variant="small" lines={1} style={{ flex: 1, minWidth: 0 }}>
        {chosen()?.name ?? uiText("sshHostThisComputer")}
      </Label>
      <Icon name="down" size={icon.sm} tone="muted" />
    </View>
  );
  const title = () => chosen()?.name ?? uiText("sshHostThisComputer");
  return (
    <>
      <If
        when={phone()}
        else={
          <Popover
            placement="bottom"
            align="start"
            offset={3}
            margin={8}
            open={open()}
            onOpenChange={(event) => open.set(event.open)}
            popupStyle={{
              width: popupWidth,
              borderWidth: 1,
              borderColor: c().strong,
              backgroundColor: c().canvas,
              boxShadow: [shadow.popover],
              ...rise().style,
            }}
            popupStartingStyle={rise().starting}
            popupEndingStyle={rise().ending}
            trigger={trigger(true)}
          >
            <View
              style={{
                height: space[32],
                justifyContent: "center",
                paddingHorizontal: space[12],
                borderBottomWidth: 1,
                borderColor: c().border,
              }}
            >
              <Label variant="caption" tone="muted">
                {uiText("sshHostProjectHost")}
              </Label>
            </View>
            <SmoothScroll
              role="menu"
              style={{ maxHeight: popupMaxHeight }}
              scrollbar={false}
            >
              {rows(false)}
            </SmoothScroll>
          </Popover>
        }
      >
        {/* A sheet's trigger is the pressable itself (as `MenuFrame`'s is), so it names itself. */}
        <View
          role="button"
          accessibilityLabel={uiText("sshHostLabel")}
          accessibilityState={{ expanded: open() }}
          accessibilityValue={{ text: chosen()?.name ?? "" }}
          onPress={() => open.set(!open())}
          focusVisibleStyle={focusRing(c())}
          style={{ minWidth: 0, cursor: "pointer" }}
        >
          {trigger(false)}
        </View>
        <Sheet
          side="bottom"
          open={open()}
          onOpenChange={(event) => open.set(event.open)}
          popupStyle={{
            width: "100%",
            borderTopWidth: 1,
            borderColor: c().strong,
            backgroundColor: c().canvas,
            maxHeight: sheetMaxHeight,
            paddingBottom: space[8] + bottomInset(),
          }}
          backdropStyle={{ backgroundColor: c().sheetScrim }}
        >
          <View
            style={{
              alignItems: "center",
              paddingTop: space[8],
              paddingBottom: space[4],
            }}
          >
            <View
              style={{
                width: space[40] - space[4],
                height: space[4],
                backgroundColor: c().strong,
              }}
            />
          </View>
          <View
            style={{
              ...row,
              height: control.touch,
              paddingLeft: space[16],
              paddingRight: space[8],
            }}
          >
            <Label weight={weight.strong} lines={1} style={grow}>
              {title()}
            </Label>
            <Button
              label={uiText("close")}
              icon="close"
              iconOnly
              iconSize={icon.md}
              tone="ghost"
              size={control.lg}
              onPress={() => open.set(false)}
            />
          </View>
          <SmoothScroll role="menu" style={{ flexShrink: 1 }} scrollbar={false}>
            {rows(true)}
          </SmoothScroll>
        </Sheet>
      </If>
      <If when={adding()}>
        <SshHostForm phone={phone()} onClose={() => adding.set(false)} />
      </If>
    </>
  );
}
