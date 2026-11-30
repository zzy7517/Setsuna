import type {
  ConversationResults,
  MachineView,
  ProjectView,
} from "@eta/client-contracts";
import type { Layout } from "../../components";
import { keymap } from "nsh";
import { signal, View } from "nsh";
import {
  Button,
  colors,
  dialogWidth,
  Field,
  focusRing,
  grow,
  Icon,
  Label,
  Modal,
  row,
  SmoothScroll,
} from "../../components";
import { control, icon, space, weight } from "../../components/tokens";
import { localizedText, uiText } from "../../i18n";
import { agentsOnMachine } from "../../services/agent-machine";
import { useHost } from "../../services/host";
import { Callout } from "../../ui";
import {
  type HostChoice,
  isHostChoice,
  useHostChoices,
} from "../hosts/host-choices";
import { HostSelector } from "../hosts/host-selector";
import { ConnectMachineButton } from "../hosts/machine-link";
import { AddProjectDialog } from "../projects/add/add-project-dialog";
import { ConversationMembers } from "./conversation-members";
import {
  machineRefusal,
  machineRefusalText,
} from "../../services/machine-refusal";
import { failureText, placeFailure } from "./place-errors";

/** The dialog's height off phones; on a phone the sheet takes part of the screen for each step. */
const dialogHeight = 560;
const phoneSheetHeight = { project: "70%", members: "86%" } as const;
/** The footer bar with the step's buttons. */
const footerHeight = { phone: 56, desktop: 52 } as const;
/** A project row's height off phones. */
const projectRowHeight = space[48];
/** How long a typed filter waits for the rest of it. */
const filterDebounce = 200;

/** A project as the first step lists it: with the machine it is on. */
interface ProjectRow {
  project: ProjectView;
  /** The machine's name, or nothing for this computer. */
  machine: string | undefined;
}

/**
 * New group (after orca's new-conversation flow turned around): a group belongs to one project,
 * so the project is picked first, on the host picked above the list (this computer, or an SSH
 * host, as a project is added on); one not there yet is added on the spot, and the group is made
 * in it. Then the group's name and its members, which are the agents of the machine the project
 * is on, and no other.
 */
export function NewGroup(props: {
  layout: Layout;
  /** Opened from a project's page: its project is picked already. */
  projectId?: string | undefined;
  onClose: () => void;
  onOpen: (id: string) => void;
}) {
  const host = useHost();
  const c = colors();
  const phone = () => props.layout === "phone";
  const step = signal<"project" | "members">(
    props.projectId === undefined ? "project" : "members",
  );
  /** The project picked, by id. */
  const pickedId = signal<string | undefined>(props.projectId);
  const project = () => host.projects().find((one) => one.id === pickedId());
  /** The host chosen, as the picker names it (this computer by the primary machine's id). */
  const choices = useHostChoices();
  const value = signal<string | undefined>(
    project()?.machineId ?? choices()[0]?.machineId,
  );
  const choice = (): HostChoice | undefined => {
    const all = choices();
    return all.find((one) => isHostChoice(value(), one, all[0]!));
  };
  /** The list's filter; a path or a name. */
  const filter = signal("");
  const shownFilter = signal("");
  /** The project row the arrow keys walked to. */
  const active = signal(0);
  const adding = signal(false);
  const saving = signal(false);
  const failure = signal<string | undefined>(undefined);
  /** The machine the failure was about, when it is one not connected. */
  const failureMachine = signal("");
  /** The group's name; none means the host names it. */
  const name = signal("");

  const primaryId = () =>
    host.list<MachineView>("machines").find((one) => one.kind === "primary")
      ?.id;
  /** The machine's name as the picker lists it (an SSH host is a machine of its own there). */
  const machineName = (id: string | undefined) =>
    id === undefined || id === primaryId()
      ? uiText("sshHostThisComputer")
      : (choices().find((one) => one.machineId === id)?.name ??
        uiText("sshHostThisComputer"));
  /** Whether a project is on the host chosen: this computer by the primary's id (or nothing), an SSH host by its machine. */
  const onChosen = (one: ProjectView) => {
    const machine = choice()?.machineId ?? primaryId();
    return (one.machineId || primaryId()) === machine;
  };
  /** The projects a group can be made in: the user's own, not put away, on the host chosen. */
  const rows = (): ProjectRow[] =>
    host
      .projects()
      .filter((one) => one.kind === "project" && !one.archived && onChosen(one))
      .map((one) => ({
        project: one,
        machine: choice()?.ssh ? choice()!.name : undefined,
      }))
      .sort((a, b) => a.project.name.localeCompare(b.project.name));
  const visible = (): ProjectRow[] => {
    const words = shownFilter().trim().toLowerCase();
    if (!words) return rows();
    return rows().filter(
      (one) =>
        one.project.name.toLowerCase().includes(words) ||
        one.project.display.toLowerCase().includes(words),
    );
  };
  const agents = () => {
    const one = project();
    if (!one) return [];
    return agentsOnMachine(host.agents(), one.machineId, primaryId());
  };
  /** The members ticked; the first agent is, until the person chooses. */
  const memberIds = signal<string[] | undefined>(undefined);
  const members = () =>
    memberIds() ??
    agents()
      .slice(0, 1)
      .map((one) => one.id);
  const steward = signal<string | null | undefined>(undefined);
  const currentSteward = () => {
    const now = members();
    const chosen = steward();
    if (chosen === null) return null;
    if (chosen && now.includes(chosen)) return chosen;
    return now[0];
  };
  const toggleAgent = (id: string) => {
    const now = members();
    const next = now.includes(id)
      ? now.filter((member) => member !== id)
      : [...now, id];
    memberIds.set(next);
    if (!next.length || (steward() === id && !next.includes(id)))
      steward.set(undefined);
  };

  // A filter waits for the typing to rest.
  let filterTimer: ReturnType<typeof setTimeout> | undefined;
  const typed = (text: string) => {
    filter.set(text);
    clearTimeout(filterTimer);
    filterTimer = setTimeout(() => {
      shownFilter.set(text);
      active.set(0);
    }, filterDebounce);
  };

  function previous() {
    if (saving()) return;
    failure.set(undefined);
    if (step() === "members" && props.projectId === undefined) {
      step.set("project");
      return;
    }
    props.onClose();
  }
  function choose(id: string) {
    pickedId.set(id);
    memberIds.set(undefined);
    steward.set(undefined);
    failure.set(undefined);
    step.set("members");
  }
  async function start() {
    const one = project();
    if (!one || members().length === 0 || saving()) return;
    saving.set(true);
    failure.set(undefined);
    try {
      const created = await host.call<ConversationResults["create"]>(
        "conversations",
        "create",
        {
          projectId: one.id,
          ...(name().trim() ? { name: name().trim() } : {}),
          agentIds: members(),
          stewardId: currentSteward(),
        },
      );
      props.onClose();
      props.onOpen(created.conversation.id);
    } catch (problem) {
      failure.set(
        machineRefusalText(problem, host.names) ??
          failureText(placeFailure(problem)),
      );
      // A machine not connected is refused by its id: the way to connect it is offered beside the failure.
      const refusal = machineRefusal(problem);
      failureMachine.set(
        refusal?.code === "machine_offline" ? (refusal.machineId ?? "") : "",
      );
      saving.set(false);
    }
  }

  // The arrow keys walk the projects of the first step; Enter picks the one walked to.
  keymap.bind(
    {
      down: () => {
        if (step() !== "project" || adding()) return;
        active.set(Math.min(active() + 1, Math.max(visible().length - 1, 0)));
      },
      up: () => {
        if (step() !== "project" || adding()) return;
        active.set(Math.max(active() - 1, 0));
      },
      enter: () => {
        if (step() !== "project" || adding()) return;
        const one = visible()[active()];
        if (one) choose(one.project.id);
      },
    },
    { when: "notEditing" },
  );

  const indexOf = (row: ProjectRow) =>
    visible().findIndex((one) => one.project.id === row.project.id);
  const projectStep = () => (
    <View style={{ gap: space[8] }}>
      <View
        style={{
          ...row,
          alignItems: "center",
          gap: space[8],
          paddingHorizontal: space[16],
        }}
      >
        <Label variant="small" tone="muted">
          {uiText("sshHostLabel")}
        </Label>
        <HostSelector
          layout={phone() ? "phone" : "desktop"}
          value={value()}
          onChange={(machine) => {
            value.set(machine);
            filter.set("");
            shownFilter.set("");
            active.set(0);
          }}
        />
      </View>
      <Label
        variant="small"
        tone="muted"
        style={{ paddingHorizontal: space[16] }}
      >
        {uiText("ngPickProject")}
      </Label>
      <View
        style={{
          marginHorizontal: space[16],
          borderWidth: 1,
          borderColor: c().strong,
          backgroundColor: c().canvas,
          height: phone() ? control.touch : control.lg,
          justifyContent: "center",
        }}
      >
        <Field
          label={uiText("ngFilter")}
          placeholder={uiText("ngFilterPlaceholder")}
          value={filter()}
          onChange={typed}
          style={{
            height: phone() ? control.touch : control.lg,
            paddingHorizontal: space[12],
            borderWidth: 0,
            backgroundColor: "transparent",
          }}
        />
      </View>
      <If when={rows().length === 0}>
        <Label
          variant="small"
          tone="muted"
          style={{ paddingHorizontal: space[16], paddingVertical: space[12] }}
        >
          {uiText("ngNoProjects")}
        </Label>
      </If>
      <If when={rows().length > 0 && visible().length === 0}>
        <Label
          variant="small"
          tone="muted"
          style={{ paddingHorizontal: space[16], paddingVertical: space[12] }}
        >
          {uiText("ngNoMatch", { query: shownFilter().trim() })}
        </Label>
      </If>
      <View style={{ borderWidth: 1, borderColor: c().border }}>
        <Each of={visible()} key={(one) => one.project.id}>
          {(one, index) => {
            const entry = () => one();
            const at = () => active() === indexOf(entry());
            return (
              <View
                role="button"
                accessibilityLabel={entry().project.name}
                accessibilityDescription={entry().project.display}
                onPress={() => choose(entry().project.id)}
                hoverStyle={{ backgroundColor: c().selected }}
                focusVisibleStyle={focusRing(c(), "inset")}
                style={{
                  ...row,
                  alignItems: "center",
                  height: phone() ? control.touch : projectRowHeight,
                  paddingHorizontal: space[12],
                  gap: space[12],
                  cursor: "pointer",
                  backgroundColor: at() ? c().selected : undefined,
                  borderTopWidth: index() === 0 ? 0 : 1,
                  borderColor: c().border,
                }}
              >
                <Icon name="folder" size={icon.md} tone="muted" />
                <View style={{ ...grow, minWidth: 0, gap: space[2] }}>
                  <Label weight={weight.strong} lines={1}>
                    {entry().project.name}
                  </Label>
                  <Label variant="small" tone="muted" lines={1}>
                    {entry().project.display}
                  </Label>
                </View>
                <Icon name="right" size={icon.sm} tone="faint" />
              </View>
            );
          }}
        </Each>
      </View>
    </View>
  );
  const membersStep = () => (
    <If when={project()}>
      {(one) => (
        <ConversationMembers
          agents={agents()}
          machineId={one().machineId}
          projectName={one().name}
          projectPath={one().display}
          machineName={machineName(
            one().machineId === primaryId() ? undefined : one().machineId,
          )}
          name={name()}
          onName={name.set}
          phone={phone()}
          agentIds={members()}
          stewardId={currentSteward()}
          onToggleAgent={toggleAgent}
          onSteward={steward.set}
        />
      )}
    </If>
  );
  return (
    <>
      <Modal
        title={uiText("ngTitle")}
        phone={phone()}
        sheet={phone()}
        overPhoneNavigation={phone()}
        modalFocus
        stepHeader
        blurBackdrop={props.layout === "desktop"}
        onClose={previous}
        width={dialogWidth.lg}
        height={
          phone()
            ? step() === "project"
              ? phoneSheetHeight.project
              : phoneSheetHeight.members
            : dialogHeight
        }
        dismissible={!saving()}
      >
        <View
          style={{
            ...row,
            height: space[40],
            flexShrink: 0,
            paddingHorizontal: phone() ? space[16] : space[20],
            gap: space[12],
            borderBottomWidth: 1,
            borderColor: c().border,
          }}
        >
          <View style={{ ...row, ...grow, gap: space[8] }}>
            <Label tracking="caps" variant="caption" tone="muted">
              {step() === "project" ? "1/2" : "2/2"}
            </Label>
            <Label variant="small" weight={weight.strong}>
              {step() === "project"
                ? uiText("ngProjectStep")
                : uiText("members")}
            </Label>
          </View>
          <Label variant="small" tone="muted">
            {step() === "project"
              ? uiText("ngNextMembers")
              : uiText("ngLastStep")}
          </Label>
          <View style={{ ...row, gap: space[4] }}>
            <View
              style={{
                width: space[8],
                height: space[8],
                backgroundColor: step() === "members" ? c().faint : c().ink,
              }}
            />
            <View
              style={{
                width: space[8],
                height: space[8],
                backgroundColor: step() === "members" ? c().ink : undefined,
                borderWidth: step() === "members" ? 0 : 1,
                borderColor: c().strong,
              }}
            />
          </View>
        </View>
        <SmoothScroll style={grow} scrollbar={false}>
          <If when={step() === "project"} else={membersStep()}>
            {projectStep()}
          </If>
          <If when={failure()}>
            {(why) => (
              <Callout
                tone="danger"
                inline
                alert
                title={why()}
                actions={
                  <ConnectMachineButton
                    machineId={failureMachine()}
                    onConnect={() => failure.set(undefined)}
                  />
                }
              />
            )}
          </If>
        </SmoothScroll>
        <If when={!phone() && step() === "project"}>
          <Label
            variant="caption"
            tone="muted"
            style={{
              paddingHorizontal: space[16],
              paddingVertical: space[4],
              borderTopWidth: 1,
              borderColor: c().border,
            }}
          >
            {uiText("ngHint")}
          </Label>
        </If>
        <View
          style={{
            ...row,
            height: phone() ? footerHeight.phone : footerHeight.desktop,
            alignItems: "center",
            gap: space[8],
            paddingHorizontal: phone() ? space[16] : space[20],
            borderTopWidth: 1,
            borderColor: c().border,
          }}
        >
          <Button
            label={step() === "project" ? uiText("cancel") : uiText("back")}
            tone="ghost"
            size={phone() ? control.touch : control.sm}
            disabled={saving()}
            onPress={previous}
          />
          <If when={step() === "project"}>
            <Button
              label={uiText("ngAddProject")}
              tone="ghost"
              size={phone() ? control.touch : control.sm}
              icon="plus"
              disabled={saving()}
              onPress={() => adding.set(true)}
            />
          </If>
          <View style={grow} />
          <If when={step() === "members"}>
            <Button
              label={localizedText("Start", "开始")}
              tone="primary"
              size={phone() ? control.touch : control.sm}
              disabled={
                members().length === 0 || !host.can("conversations.create")
              }
              busy={saving()}
              onPress={() => void start()}
            />
          </If>
        </View>
      </Modal>
      <If when={adding()}>
        <AddProjectDialog
          layout={props.layout}
          // On the host chosen above the list.
          machineId={choice()?.machineId}
          onClose={() => adding.set(false)}
          onAdded={(id) => {
            adding.set(false);
            choose(id);
          }}
        />
      </If>
    </>
  );
}
