import type { TaskResults } from "@eta/client-contracts";
import type { JSX } from "nsh";
import { signal, View } from "nsh";
import {
  ActionItem,
  ActionMenu,
  Button,
  colors,
  dialogWidth,
  Field,
  Label,
  Modal,
  row,
  textFaces,
  textStyle,
} from "../../components";
import { sendShortcut } from "../../components/eta-editor";
import { control, icon, radius, space } from "../../components/tokens";
import { uiText } from "../../i18n";
import { agentAllowedOnMachine } from "../../services/agent-machine";
import { useHost } from "../../services/host";
import { uploadTaskFiles } from "../../services/upload-queue";
import { createDescription, DescriptionBox } from "./description-box";
import { taskGroups } from "./task-place";

/** A property menu's width: wide enough for a task's title. */
const propertyMenuWidth = 240;

export function NewTask(props: {
  phone: boolean;
  conversation?: string;
  /**
   * The project the task is made for, from that project's page: it starts selected. The form
   * still offers a conversation, but only a group chat, and never a chat of one member.
   */
  projectId?: string;
  onOpen: (id: string) => void;
  onClose: () => void;
}) {
  const host = useHost();
  const c = colors();
  const type = textFaces();
  const title = signal("");
  const agent = signal("");
  const conversation = signal(
    props.projectId ? "" : (props.conversation ?? ""),
  );
  const pickedProject = signal(props.projectId ?? "");
  const parent = signal("");
  const waitsFor = signal<string[]>([]);
  const start = signal<"ready" | "backlog">("ready");
  const busy = signal(false);
  const projects = () =>
    host
      .projects()
      .filter((item) => item.kind === "project" && !item.archived)
      .sort((a, b) => a.name.localeCompare(b.name));
  /** Group chats a task can be filed in. A chat of one member is never one of them. */
  const groups = () =>
    taskGroups(host.conversations(), pickedProject() || undefined);
  const chosenConversation = () =>
    groups().some((entry) => entry.id === conversation()) ? conversation() : "";
  const selectedParent = () =>
    parent() ? host.tasks().find((task) => task.id === parent()) : undefined;
  const effectiveGroup = () => {
    const chosenId = chosenConversation() || selectedParent()?.conversationId;
    return chosenId
      ? host.conversations().find((entry) => entry.id === chosenId)
      : undefined;
  };
  const shownProjectId = () => {
    const conv = host
      .conversations()
      .find((entry) => entry.id === chosenConversation());
    if (conv) {
      const found = host
        .projects()
        .find((entry) => entry.id === conv.projectId);
      if (found && found.kind !== "agent_home") return found.id;
    }
    return pickedProject();
  };
  const projectMachineId = () => {
    const projectId =
      effectiveGroup()?.projectId ?? (shownProjectId() || undefined);
    if (!projectId) return undefined;
    const found = host.projects().find((entry) => entry.id === projectId);
    return found && found.kind !== "agent_home" ? found.machineId : undefined;
  };
  const eligiblePeople = () => {
    const machineId = projectMachineId();
    // The bot's own agent does not limit who does the task: anyone on that machine.
    return host
      .people()
      .filter((entry) => agentAllowedOnMachine(entry, machineId));
  };
  const executor = () => {
    const candidates = eligiblePeople();
    const picked = agent();
    if (picked && candidates.some((entry) => entry.id === picked))
      return picked;
    return candidates[0]?.id || "";
  };
  /** What a task can wait for or belong to: the project's own, when it is made for a project. */
  const tasks = () =>
    host
      .tasks()
      .filter(
        (task) =>
          task.status !== "cancelled" &&
          (!pickedProject() || task.projectId === pickedProject()),
      );
  const titleOf = (id: string) =>
    host.tasks().find((task) => task.id === id)?.title ?? "";
  const description = createDescription({
    text: "",
    onSubmit: () => void save(),
  });
  const ready = () =>
    !!title().trim() && !!executor() && !busy() && !description.tooLong();
  function selectConversation(id: string) {
    conversation.set(id);
    if (!id) return;
    const item = host.conversations().find((entry) => entry.id === id);
    if (!item) return;
    const found = host.projects().find((entry) => entry.id === item.projectId);
    if (found && found.kind !== "agent_home") pickedProject.set(found.id);
  }
  function selectProject(id: string) {
    pickedProject.set(id);
    const current = chosenConversation();
    if (!current) return;
    const conv = host.conversations().find((entry) => entry.id === current);
    if (conv && conv.projectId !== id) conversation.set("");
  }
  function clearProject() {
    pickedProject.set("");
    conversation.set("");
  }
  async function save() {
    if (!ready()) return;
    busy.set(true);
    const text = description.read();
    const pending = description.pendingFiles();
    const convId = chosenConversation();
    const projId = convId ? "" : shownProjectId();
    const result = await host.action(() =>
      host.call<TaskResults["create"]>("tasks", "create", {
        parent: parent() || undefined,
        tasks: [
          {
            title: title().trim(),
            description: text,
            assignee: executor(),
            dependsOn: waitsFor().map((task) => ({ task })),
          },
        ],
        status: start() === "backlog" ? "backlog" : "todo",
        ...(projId ? { projectId: projId } : {}),
        conversationId: convId || undefined,
      }),
    );
    const made = result?.tasks[0];
    if (made && pending.length > 0) {
      try {
        const uploaded = await uploadTaskFiles(host, made.id, pending);
        await host.call("tasks", "update", {
          taskId: made.id,
          description: text,
          attachments: uploaded.map((file) => file.id),
        });
      } catch {
        // The task is made; its pictures can be added again from the page.
      }
    }
    busy.set(false);
    if (made) {
      props.onClose();
      props.onOpen(made.id);
    }
  }
  const projectName = () =>
    projects().find((entry) => entry.id === shownProjectId())?.name ?? "";
  const groupName = () =>
    groups().find((entry) => entry.id === chosenConversation())?.name ?? "";
  return (
    <Modal
      title={uiText("newTask")}
      width={dialogWidth.lg}
      phone={props.phone}
      compact={!props.phone}
      onClose={props.onClose}
    >
      <View
        style={
          props.phone
            ? { padding: space[16], gap: space[12] }
            : { paddingTop: space[16], gap: space[12] }
        }
      >
        <View style={{ gap: space[12] }}>
          <View style={{ gap: space[4] }}>
            <Label variant="caption">{uiText("title")}</Label>
            <Field
              label={uiText("title")}
              placeholder={uiText("newTaskTitlePlaceholder")}
              value={title()}
              onChange={title.set}
              style={{
                height: control.lg,
                paddingHorizontal: space[12],
                ...textStyle(type("small")),
                borderColor: c().strong,
              }}
            />
          </View>
          <View style={{ gap: space[4] }}>
            <Label variant="caption">{uiText("description")}</Label>
            <DescriptionBox
              description={description}
              label={uiText("description")}
              placeholder={uiText("newTaskDescriptionPlaceholder")}
              phone={props.phone}
            />
          </View>
        </View>
        <View
          style={{
            ...row,
            flexWrap: "wrap",
            alignItems: "center",
            gap: space[8],
            flexShrink: 0,
          }}
        >
          <FieldPill
            label={uiText("newTaskStart")}
            value={uiText(start() === "backlog" ? "backlogFirst" : "whenReady")}
            phone={props.phone}
          >
            <ActionItem
              label={uiText("whenReady")}
              checked={start() === "ready"}
              onSelect={() => start.set("ready")}
            />
            <ActionItem
              label={uiText("backlogFirst")}
              checked={start() === "backlog"}
              onSelect={() => start.set("backlog")}
            />
          </FieldPill>
          <FieldPill
            label={uiText("executor")}
            value={host.agent(executor())?.name ?? uiText("notSet")}
            empty={!executor()}
            phone={props.phone}
            emptyMenu={
              eligiblePeople().length ? undefined : uiText("noAgentsToPick")
            }
          >
            <Each of={eligiblePeople()} key={(entry) => entry.id}>
              {(entry) => (
                <ActionItem
                  label={entry().name}
                  checked={executor() === entry().id}
                  onSelect={() => agent.set(entry().id)}
                />
              )}
            </Each>
          </FieldPill>
          <FieldPill
            label={uiText("newTaskIn")}
            value={groupName() || uiText("notSet")}
            empty={!chosenConversation()}
            phone={props.phone}
            clearLabel={chosenConversation() ? uiText("clearIn") : undefined}
            onClear={
              chosenConversation() ? () => conversation.set("") : undefined
            }
          >
            <ActionItem
              label={uiText("none")}
              checked={!chosenConversation()}
              onSelect={() => conversation.set("")}
            />
            <Each of={groups()} key={(entry) => entry.id}>
              {(entry) => (
                <ActionItem
                  label={entry().name}
                  checked={chosenConversation() === entry().id}
                  onSelect={() => selectConversation(entry().id)}
                />
              )}
            </Each>
          </FieldPill>
          <FieldPill
            label={uiText("taskWaitsForLabel")}
            value={
              waitsFor().length
                ? waitsFor().map(titleOf).join(", ")
                : uiText("notSet")
            }
            empty={!waitsFor().length}
            phone={props.phone}
            emptyMenu={tasks().length ? undefined : uiText("noTasksToWaitFor")}
          >
            <Each of={tasks()} key={(task) => task.id}>
              {(task) => (
                <ActionItem
                  label={`#${task().number} ${task().title}`}
                  checked={waitsFor().includes(task().id)}
                  onSelect={() =>
                    waitsFor.update((ids) =>
                      ids.includes(task().id)
                        ? ids.filter((id) => id !== task().id)
                        : [...ids, task().id],
                    )
                  }
                />
              )}
            </Each>
          </FieldPill>
          <FieldPill
            label={uiText("newTaskProject")}
            value={projectName() || uiText("notSet")}
            empty={!projectName()}
            phone={props.phone}
            clearLabel={projectName() ? uiText("clearProject") : undefined}
            onClear={projectName() ? clearProject : undefined}
            emptyMenu={
              projects().length ? undefined : uiText("noProjectsToPick")
            }
          >
            <ActionItem
              label={uiText("none")}
              checked={!shownProjectId()}
              onSelect={clearProject}
            />
            <Each of={projects()} key={(entry) => entry.id}>
              {(entry) => (
                <ActionItem
                  label={entry().name}
                  checked={shownProjectId() === entry().id}
                  onSelect={() => selectProject(entry().id)}
                />
              )}
            </Each>
          </FieldPill>
          <FieldPill
            label={uiText("taskBelongsTo")}
            value={parent() ? titleOf(parent()) : uiText("notSet")}
            empty={!parent()}
            phone={props.phone}
          >
            <ActionItem
              label={uiText("none")}
              checked={!parent()}
              onSelect={() => parent.set("")}
            />
            <Each of={tasks()} key={(task) => task.id}>
              {(task) => (
                <ActionItem
                  label={`#${task().number} ${task().title}`}
                  checked={parent() === task().id}
                  onSelect={() => parent.set(task().id)}
                />
              )}
            </Each>
          </FieldPill>
        </View>
        <View
          style={{
            ...row,
            gap: space[8],
            justifyContent: "flex-end",
            flexShrink: 0,
          }}
        >
          <Button label={uiText("cancel")} onPress={props.onClose} />
          <Button
            label={uiText("newTaskCreate")}
            tone="primary"
            shortcut={props.phone ? undefined : sendShortcut}
            disabled={!ready() && !busy()}
            busy={busy()}
            onPress={() => void save()}
          />
        </View>
      </View>
    </Modal>
  );
}

/** One property on the toolbar: a pill that opens its menu. An empty value is a quiet "not set". */
function FieldPill(props: {
  label: string;
  value: string;
  empty?: boolean;
  phone: boolean;
  clearLabel?: string;
  onClear?: () => void;
  emptyMenu?: string;
  children?: JSX.Element;
}) {
  const c = colors();
  const height = () => (props.phone ? control.touch : control.lg);
  return (
    <View
      style={{
        ...row,
        alignItems: "center",
        flexShrink: 1,
        minWidth: 0,
        maxWidth: "100%",
        borderWidth: 1,
        borderColor: c().border,
        borderRadius: radius.pill,
        backgroundColor: c().canvas,
      }}
    >
      <ActionMenu
        label={props.label}
        value={props.value}
        valueTone={props.empty ? "muted" : undefined}
        truncateValue
        popupWidth={propertyMenuWidth}
        empty={props.emptyMenu}
        triggerStyle={{
          height: height(),
          borderWidth: 0,
          borderRadius: radius.pill,
          flexShrink: 1,
          minWidth: 0,
          maxWidth: "100%",
          backgroundColor: "transparent",
        }}
      >
        {props.children}
      </ActionMenu>
      <If when={props.onClear}>
        <Button
          label={props.clearLabel ?? props.label}
          icon="close"
          iconOnly
          tone="ghost"
          size={height()}
          iconSize={icon.sm}
          onPress={() => props.onClear?.()}
        />
      </If>
    </View>
  );
}
