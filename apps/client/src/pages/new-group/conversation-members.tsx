import type { AgentView, MachineView } from "@eta/client-contracts";
import { View } from "nsh";
import {
  Button,
  colors,
  Field,
  grow,
  Icon,
  Label,
  row,
} from "../../components";
import { AgentFace } from "../../components/agent-face";
import { CheckControl } from "../../components/check-control";
import { EmptyState } from "../../components/empty-state";
import {
  avatar,
  control,
  icon,
  opacity,
  space,
  weight,
} from "../../components/tokens";
import { localizedText, uiText } from "../../i18n";
import { onlyOnMachineNote } from "../../services/agent-machine";
import { useHost } from "../../services/host";
import { useLoadState } from "../../services/load-status";

/** A member row: a finger's row on phones, a list row elsewhere. */
const memberRowHeight = { phone: 52, desktop: 36 } as const;

/** The steward's slot at the end of a row, kept when unticked so the columns line up. */
const stewardColumnWidth = 104;

/**
 * The members of a new group (after orca's member picker): the agents of the machine the group's
 * project is on, and no other, each ticked or not; the steward is chosen on a ticked row.
 */
export function ConversationMembers(props: {
  /** The agents that can work in this group: those on the project's machine. */
  agents: AgentView[];
  /** The project's machine, as places name it. */
  machineId: string | undefined;
  /** What the group works in: the project's name, and where it is. */
  projectName: string;
  projectPath: string;
  machineName: string;
  /** The group's name, typed here; empty lets the host name it. */
  name: string;
  onName: (name: string) => void;
  phone: boolean;
  agentIds: string[];
  stewardId: string | null | undefined;
  onToggleAgent: (id: string) => void;
  onSteward: (id: string | null) => void;
}) {
  const host = useHost();
  const load = useLoadState({ targets: () => ["agents"] });
  const c = colors();
  const machines = () => host.list<MachineView>("machines");
  return (
    <>
      <View
        style={{
          ...row,
          gap: space[8],
          marginHorizontal: space[16],
          marginTop: space[12],
          height: props.phone ? space[32] : undefined,
        }}
      >
        <Icon name="folder" size={icon.md} />
        <Label variant="small" lines={1}>
          {`${props.projectName} · ${props.projectPath} · ${props.machineName}`}
        </Label>
      </View>
      <View
        style={{
          paddingHorizontal: space[16],
          paddingTop: space[12],
          paddingBottom: space[8],
          gap: space[4],
        }}
      >
        <Label variant="caption">{uiText("ngName")}</Label>
        <Field
          label={uiText("ngName")}
          placeholder={uiText("ngNamePlaceholder")}
          value={props.name}
          onChange={props.onName}
          style={{
            height: props.phone ? control.touch : control.lg,
            paddingHorizontal: space[12],
            borderWidth: 1,
            borderColor: c().strong,
            backgroundColor: c().canvas,
          }}
        />
      </View>
      <Label
        tone="muted"
        style={{
          paddingHorizontal: space[16],
          paddingTop: space[4],
          paddingBottom: space[8],
        }}
      >
        {uiText("ngWho")}
      </Label>
      <Each of={props.agents} key={(agent) => agent.id}>
        {(agent, index) => {
          const note = () =>
            onlyOnMachineNote(agent(), props.machineId, machines());
          const disabled = () => note() !== undefined;
          const checked = () =>
            !disabled() && props.agentIds.includes(agent().id);
          const steward = () => !disabled() && props.stewardId === agent().id;
          return (
            <View
              style={{
                ...row,
                height: props.phone
                  ? memberRowHeight.phone
                  : memberRowHeight.desktop,
                gap: space[12],
                marginHorizontal: space[16],
                paddingRight: space[4],
                borderTopWidth: index() === 0 ? 1 : 0,
                borderBottomWidth: 1,
                borderColor: c().border,
              }}
            >
              <CheckControl
                label={agent().name}
                checked={checked()}
                disabled={disabled()}
                onChange={() => {
                  if (!disabled()) props.onToggleAgent(agent().id);
                }}
                hoverStyle={{ backgroundColor: c().selected }}
                size={icon.md}
                indicatorStyle={{
                  borderColor: checked() ? c().ink : c().strong,
                }}
                style={{
                  ...row,
                  ...grow,
                  alignSelf: "stretch",
                  gap: space[12],
                  paddingHorizontal: space[4],
                  cursor: disabled() ? "default" : "pointer",
                  ...(disabled() ? { opacity: opacity.disabled } : {}),
                }}
              >
                <AgentFace id={agent().id} size={avatar.md} />
                <Label style={grow} lines={1}>
                  {agent().name}
                </Label>
                <Label variant="caption" tone="muted">
                  {note() ??
                    (agent().runtime === "claude"
                      ? "Claude Code"
                      : agent().runtime === "codex"
                        ? "Codex"
                        : agent().runtime === "eta" || !agent().runtime
                          ? localizedText("eta (built-in)", "eta（内置）")
                          : agent().runtime)}
                </Label>
              </CheckControl>
              {/* The steward is chosen on its own row; pressed again, the
                  group has none. Unticked rows keep the slot so the columns
                  line up. */}
              <View
                style={{
                  ...row,
                  justifyContent: "flex-end",
                  width: stewardColumnWidth,
                  flexShrink: 0,
                }}
              >
                <If when={checked()}>
                  <Button
                    label={uiText(steward() ? "steward2" : "makeSteward")}
                    tone={steward() ? "primary" : "ghost"}
                    selected={steward()}
                    labelWeight={weight.regular}
                    size={props.phone ? control.md : control.sm}
                    style={{ paddingHorizontal: space[12] }}
                    onPress={() =>
                      props.onSteward(steward() ? null : agent().id)
                    }
                  />
                </If>
              </View>
            </View>
          );
        }}
      </Each>
      <If when={!props.agents.length}>
        <EmptyState
          size="row"
          status={load.shown()}
          loading={uiText("loadingAgents")}
          error={{
            title: uiText("agentsDidNotLoad"),
            retry: load.retry,
            retrying: load.retrying(),
          }}
          empty={{ title: uiText("ngNoAgents", { name: props.machineName }) }}
          style={{ padding: space[16] }}
        />
      </If>
    </>
  );
}
