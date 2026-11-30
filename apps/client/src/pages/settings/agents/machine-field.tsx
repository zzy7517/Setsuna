import type { AgentForm } from "./form";
import type { JSX } from "nsh";
import { isExternalRuntime } from "@eta/client-contracts";
import { View } from "nsh";
import {
  ActionItem,
  ActionMenu,
  colors,
  grow,
  Label,
  row,
} from "../../../components";
import { CheckControl } from "../../../components/check-control";
import { StatusDot } from "../../../components/status-dot";
import { control, icon, space, weight } from "../../../components/tokens";
import { localizedText, uiText } from "../../../i18n";

import { EditorRow } from "./editor-row";

/** A machine to pick: its name and the line under it. */
const optionRow = 56;
/** One row of the block: a machine, or following the project (`id` null). */
interface MachineRow {
  id: string | null;
  title: string;
  detail: string;
  online: boolean;
}

export function MachineField(props: { form: AgentForm }) {
  const {
    phoneEditor,
    machineId,
    machines,
    creating,
    stacked,
    selectStyle,
    runtime,
    saved,
  } = props.form;
  const external = () => isExternalRuntime(runtime());
  const c = colors();
  // The editor lists where the agent runs as rows (the design's Runs on block); the creator
  // keeps a select.
  if (!creating) {
    const items = (): MachineRow[] => [
      ...(external()
        ? []
        : [
            {
              id: null,
              title: localizedText("Follow the project", "随项目选择"),
              detail: localizedText(
                "Runs on the machine the project is on",
                "在项目所在的机器上运行",
              ),
              online: false,
            },
          ]),
      ...machines().map((item) => ({
        id: item.id,
        title:
          item.kind === "primary"
            ? localizedText(`${item.name} (primary)`, `${item.name}（主机）`)
            : item.name,
        // An SSH host's machine says it is connected over ssh, as the host picker says.
        detail:
          item.kind === "ssh"
            ? `${uiText("sshStatusConnected")} - ${uiText("sshHostSsh")}`
            : item.status === "online"
              ? localizedText("Online", "在线")
              : localizedText("Offline", "离线"),
        online: item.status === "online",
      })),
    ];
    const block = (rows: JSX.Element, note?: JSX.Element) => (
      <View role="radiogroup" accessibilityLabel={uiText("runsOn")}>
        <View
          style={{
            paddingHorizontal: space[16],
            height: control.touch,
            justifyContent: "center",
            borderBottomWidth: 1,
            borderColor: c().border,
          }}
        >
          <Label weight={weight.strong}>{uiText("runsOn")}</Label>
        </View>
        {rows}
        <If when={note}>
          {(text) => (
            <View
              style={{
                paddingHorizontal: space[16],
                paddingVertical: space[8],
                borderBottomWidth: 1,
                borderColor: c().border,
              }}
            >
              <Label variant="small" tone="muted">
                {text()}
              </Label>
            </View>
          )}
        </If>
      </View>
    );
    const rowOf = (item: MachineRow, change?: () => void) => (
      <CheckControl
        role="radio"
        label={item.title}
        checked={change ? machineId() === item.id : true}
        disabled={change === undefined}
        onChange={change ?? (() => {})}
        size={icon.md}
        style={{
          ...row,
          minHeight: optionRow,
          paddingHorizontal: space[24],
          gap: space[16],
          borderBottomWidth: 1,
          borderColor: c().border,
          ...(change ? { cursor: "pointer" } : {}),
        }}
      >
        <View style={{ ...grow, gap: space[2] }}>
          <Label weight={weight.regular} lines={1}>
            {item.title}
          </Label>
          <View style={{ ...row, gap: space[4] }}>
            <If when={item.id}>
              <StatusDot color={item.online ? c().green : c().strong} />
            </If>
            <Label variant="small" tone="muted">
              {item.detail}
            </Label>
          </View>
        </View>
      </CheckControl>
    );
    // A saved external agent that says no machine is not as the host makes them: it may be
    // pinned, to this computer, where the host counts it anyway.
    if (external() && saved && !saved.machineId)
      return block(
        <Each of={items()} key={(item) => item.id}>
          {(item) => rowOf(item(), () => machineId.set(item().id))}
        </Each>,
      );
    // An agent keeps the machine it was made on: its folder, its chats and its sessions are
    // there, and the host refuses a change (`machine_fixed`). Where it runs is said, not chosen;
    // another machine means another agent.
    const kept = () =>
      items().find((item) => item.id === machineId()) ??
      (machineId()
        ? {
            id: machineId()!,
            title: localizedText("Unavailable machine", "机器不可用"),
            detail: localizedText("Not connected", "未连接"),
            online: false,
          }
        : items().find((item) => item.id === null));
    return block(
      <If when={kept()}>{(item) => rowOf(item())}</If>,
      <Label variant="small" tone="muted">
        {uiText("machineFixedNote")}
      </Label>,
    );
  }
  return (
    <EditorRow label={uiText("runsOn")} stack={stacked()}>
      <ActionMenu
        label={uiText("runsOn")}
        value={
          machines().find((item) => item.id === machineId())?.name ??
          (machineId()
            ? localizedText("Unavailable machine", "机器不可用")
            : external()
              ? localizedText("Choose a machine", "选择机器")
              : uiText("followProject"))
        }
        triggerStyle={selectStyle()}
      >
        <If when={!external()}>
          <ActionItem
            label={uiText("followProject")}
            checked={!machineId()}
            onSelect={() => machineId.set(null)}
          />
        </If>
        <Each of={machines()} key={(item) => item.id}>
          {(item) => (
            <ActionItem
              label={item().name}
              checked={machineId() === item().id}
              onSelect={() => machineId.set(item().id)}
            />
          )}
        </Each>
      </ActionMenu>
    </EditorRow>
  );
}
