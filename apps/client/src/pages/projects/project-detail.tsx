import type {
  BoardTaskStatus,
  ConversationSummary,
  ProjectView,
} from "@eta/client-contracts";
import type { Layout } from "../../components";
import { MAX_PROJECT_DESCRIPTION, TASK_STATUSES } from "@eta/client-contracts";
import { effect, signal, View } from "nsh";
import {
  ActionItem,
  ActionMenu,
  Button,
  colors,
  Field,
  focusRing,
  grow,
  Header,
  Icon,
  Label,
  row,
  SmoothScroll,
} from "../../components";
import { Callout, ConfirmDialog, FieldDialog, Tabs } from "../../ui";
import { showToast } from "../../components/toast";
import { control, icon, opacity, space, weight } from "../../components/tokens";
import { uiText } from "../../i18n";
import { groupInProject, taskInProject } from "../../services/bindings";
import { useFeatures } from "../../services/features";
import { follow, relativeTime, useHost } from "../../services/host";
import { sshHostOf, useSshHosts } from "../../services/ssh-hosts";
import { MachineLinkNote, machineLinkOf } from "../hosts/machine-link";
import { statusName, TaskGlyph } from "../tasks/status";
import { TaskWorkspace } from "../tasks/task-workspace";
import { projectFailure, type ProjectFailure } from "./project-failure";

/** The statuses the board always shows a column for; the others are counted only when they have a task. */
const counted: readonly BoardTaskStatus[] = [
  "backlog",
  "todo",
  "in_progress",
  "in_review",
  "blocked",
  "done",
];
/** The overview's column: it does not run the whole width of a wide window. */
const overviewWidth = 760;
/** The description's box. */
const descriptionHeight = 160;

const activityOf = (project: ProjectView) =>
  project.lastActivityAt ?? project.updatedAt;

/**
 * A project's page: its name (which can be changed) and where it is; what the user wrote about it
 * for the agents, and how its tasks stand; and, as a tab of its own, the task board with this
 * project's tasks alone (`TaskWorkspace`, as the Tasks page draws it).
 *
 * A task opened here is the page's: leaving the page (back, put away, another project opened,
 * the Overview tab) closes it, so it does not stand beside another project's list, or cover it
 * on a phone.
 */
export function ProjectDetail(props: {
  layout: Layout;
  project: ProjectView;
  taskId: string;
  onBack: () => void;
  onOpenTask: (id: string) => void;
  onRelatedTask: (id: string) => void;
  onCloseTask: () => void;
  /** The open task closed, and the related ones under it: the page is left. */
  onLeaveTasks: () => void;
  onCreateTask: () => void;
  /** One of the project's groups opened, as the sidebar opens one. */
  onOpenConversation: (id: string) => void;
  /** A group made in this project, from its page. */
  onNewGroup: () => void;
}) {
  const host = useHost();
  const c = colors();
  const features = useFeatures();
  const phone = () => props.layout === "phone";
  /** The SSH host the project is on, when it is not on this machine. */
  const sshHosts = useSshHosts();
  const remote = () => sshHostOf(sshHosts(), props.project.machineId);
  const link = () => machineLinkOf(sshHosts(), props.project.machineId);
  /**
   * A host that keeps connections puts its program on the SSH host: groups and tasks run there
   * too, and what the project's description says is read by the agents that take its tasks.
   */
  const runsThere = () => !remote() || host.can("sshHosts.connect");
  /** An SSH host this host cannot run anything on: said as it is, not as if one did. */
  const remoteIdle = () => Boolean(remote()) && !runsThere();
  /** Whether groups can be made at all: the host has the op, and the machine can run them. */
  const withGroups = () => host.can("conversations.create") && runsThere();
  const tab = signal<"overview" | "tasks" | "groups">("overview");
  const dialog = signal<"" | "rename" | "remove">("");
  follow(() => "projects");
  // The overview counts the board, and the other tab is it; the groups tab counts the groups.
  follow(() => (features.tasks() ? "tasks" : undefined));
  follow(() => (withGroups() ? "conversations" : undefined));
  /** The groups that work in this project, in any position, the one that changed last first. */
  const groups = () =>
    host
      .conversations()
      .filter((one) => groupInProject(one, props.project.id))
      .sort(
        (a, b) =>
          Number(a.archived) - Number(b.archived) ||
          (b.lastMessageAt ?? b.updatedAt) - (a.lastMessageAt ?? a.updatedAt),
      );
  const project = () => props.project;
  /** Its tasks on the board, as the list has them: a task of several projects is under each. */
  const tasks = () =>
    features.tasks()
      ? host
          .tasks()
          .filter(
            (task) => taskInProject(task, project().id) && !task.archivedAt,
          )
      : [];
  /**
   * How many of its tasks are on the board, counted as the host counts them (neither archived
   * nor cancelled): the host's count, else the list's. The tiles count the same tasks.
   */
  const onTheBoard = () =>
    tasks().filter((task) => task.status !== "cancelled");
  const onBoard = () => project().tasks?.total ?? onTheBoard().length;
  const counts = () =>
    TASK_STATUSES.map((status) => ({
      status,
      count: onTheBoard().filter((task) => task.status === status).length,
    })).filter((entry) => entry.count > 0 || counted.includes(entry.status));
  /** The tabs: back to the Overview, the task open in the other one goes with it. */
  const changeTab = (value: "overview" | "tasks" | "groups") => {
    if (value !== "tasks") props.onLeaveTasks();
    tab.set(value);
  };
  /** Off the page, to the list: the task open in it closes, and the related ones under it. */
  const leave = () => {
    props.onLeaveTasks();
    props.onBack();
  };

  /* ---------------------------------------------------------------- what can be changed */
  const saved = () => project().description ?? "";
  const draft = signal(saved());
  const saving = signal(false);
  /** Why the description was refused: said under it, where it was written. */
  const draftFailure = signal<ProjectFailure | undefined>(undefined);
  /** Why anything else on the page was refused: in the dialog that asked, or else under the header. */
  const failure = signal<ProjectFailure | undefined>(undefined);
  const dirty = () => draft() !== saved();
  // What is not being written follows what is saved, as another change of it comes in.
  effect(() => {
    if (!dirty()) draft.set(saved());
  });
  async function saveDescription() {
    if (!dirty() || saving()) return;
    saving.set(true);
    draftFailure.set(undefined);
    try {
      await host.optimistic(project().id, { description: draft() }, () =>
        host.call("projects", "update", {
          projectId: project().id,
          description: draft(),
        }),
      );
      showToast({ title: uiText("projectDescriptionSaved") });
    } catch (problem) {
      draftFailure.set(projectFailure(problem));
    } finally {
      saving.set(false);
    }
  }
  /** The name as the dialog has it, until it is saved. */
  const renamed = signal("");
  const renaming = signal(false);
  const nameValid = () =>
    renamed().trim() !== "" && renamed().trim() !== project().name;
  async function rename() {
    if (!nameValid() || renaming()) return;
    renaming.set(true);
    failure.set(undefined);
    try {
      await host.call("projects", "update", {
        projectId: project().id,
        name: renamed().trim(),
      });
      dialog.set("");
    } catch (problem) {
      failure.set(projectFailure(problem));
    } finally {
      renaming.set(false);
    }
  }
  const askRename = () => {
    renamed.set(project().name);
    failure.set(undefined);
    dialog.set("rename");
  };
  const removing = signal(false);
  async function archive(archived: boolean) {
    removing.set(true);
    failure.set(undefined);
    try {
      await host.call("projects", "update", {
        projectId: project().id,
        archived,
      });
      dialog.set("");
      // Taken out of the list: back to it, where it is under what was put away.
      if (archived) leave();
    } catch (problem) {
      failure.set(projectFailure(problem));
    } finally {
      removing.set(false);
    }
  }
  /** A failure no dialog asks about (a restoration): said under the header, until it is put away. */
  const notice = () => (dialog() === "" ? failure() : undefined);

  const tabs = () => [
    { value: "overview" as const, label: uiText("projectOverview") },
    ...(features.tasks()
      ? [
          {
            value: "tasks" as const,
            label: uiText("projectTasks"),
            count: onBoard(),
          },
        ]
      : []),
    ...(withGroups()
      ? [
          {
            value: "groups" as const,
            label: uiText("projectTabGroups"),
            count: groups().length,
          },
        ]
      : []),
  ];
  return (
    <View style={{ ...grow, backgroundColor: c().canvas }}>
      <Header
        title={project().name}
        subtitle={project().display}
        layout={props.layout}
        inset={phone() ? undefined : space[16]}
        end={phone() ? space[8] : space[12]}
        onBack={leave}
      >
        <View style={{ flex: 1 }} />
        <If when={project().archived}>
          <Label variant="small" tone="muted" style={{ marginRight: space[8] }}>
            {uiText("archivedLabel")}
          </Label>
        </If>
        <If when={remote()}>
          {(where) => (
            <Label
              variant="small"
              tone="muted"
              style={{ marginRight: space[8] }}
            >
              {uiText("projectOnHost", { name: where().name })}
            </Label>
          )}
        </If>
        <ActionMenu
          label={uiText("projectActions")}
          triggerStyle={{
            minWidth: space[24],
            width: space[24],
            height: space[24],
            paddingHorizontal: 0,
          }}
          // The row is already a header's: a step darker, so the menu reads as its own target.
          triggerHoverStyle={{ backgroundColor: c().border }}
        >
          <ActionItem label={uiText("projectRename")} onSelect={askRename} />
          <If
            when={project().archived}
            else={
              <ActionItem
                label={uiText("projectRemove")}
                tone="red"
                onSelect={() => dialog.set("remove")}
              />
            }
          >
            <ActionItem
              label={uiText("projectRestore")}
              onSelect={() => void archive(false)}
            />
          </If>
        </ActionMenu>
      </Header>
      <If when={notice()}>
        {(why) => (
          <View
            style={{
              paddingHorizontal: space[8],
              paddingVertical: space[4],
              borderBottomWidth: 1,
              borderColor: c().border,
              backgroundColor: c().surface,
            }}
          >
            <Callout
              tone="danger"
              title={why().text}
              description={why().detail}
              actions={
                <Button
                  label={uiText("dismissError")}
                  tone="ghost"
                  size={control.sm}
                  labelTone="muted"
                  hoverTone="ink"
                  onPress={() => failure.set(undefined)}
                />
              }
            />
          </View>
        )}
      </If>
      <If when={project().archived}>
        <View
          style={{
            paddingHorizontal: space[16],
            paddingVertical: space[8],
            borderBottomWidth: 1,
            borderColor: c().border,
            backgroundColor: c().surface,
          }}
        >
          <Label variant="small" tone="muted">
            {uiText("projectArchivedNote")}
          </Label>
        </View>
      </If>
      {/* On an SSH host nothing runs yet: said here, and New is closed on the board. */}
      <If when={remote()}>
        {(where) => (
          <View
            style={{
              paddingHorizontal: space[16],
              paddingVertical: space[8],
              borderBottomWidth: 1,
              borderColor: c().border,
              backgroundColor: c().surface,
            }}
          >
            <Label variant="small" tone="muted">
              {uiText(
                runsThere() ? "projectRemoteNoteRunning" : "projectRemoteNote",
                { name: where().name },
              )}
            </Label>
          </View>
        )}
      </If>
      {/* The link to that host is down: what is there goes on all the same, and the way to connect it is here. */}
      <If when={link()}>
        {(one) => <MachineLinkNote link={one()} what="work" />}
      </If>
      <If when={tabs().length > 1}>
        <Tabs
          options={tabs()}
          value={tab()}
          stretch={phone()}
          onChange={changeTab}
        />
      </If>
      <If
        when={tab() === "tasks" && features.tasks()}
        else={
          <If
            when={tab() === "groups" && withGroups()}
            else={
              <SmoothScroll style={grow} scrollbar={false}>
                <View
                  style={{
                    width: "100%",
                    maxWidth: overviewWidth,
                    gap: space[32],
                    paddingHorizontal: phone() ? space[16] : space[24],
                    paddingTop: space[24],
                    paddingBottom: space[32],
                  }}
                >
                  {/* What the agents are told; on an SSH host none is told yet, and the box says so */}
                  <View style={{ gap: space[8] }}>
                    <View
                      style={{
                        ...row,
                        alignItems: "baseline",
                        gap: space[8],
                        flexWrap: "wrap",
                      }}
                    >
                      <Label weight={weight.strong}>
                        {uiText("projectDescriptionLabel")}
                      </Label>
                      <Label variant="small" tone="muted">
                        {uiText(
                          remoteIdle()
                            ? "projectDescriptionHintRemote"
                            : "projectDescriptionHint",
                        )}
                      </Label>
                    </View>
                    <If when={!saved() && !dirty()}>
                      <Label variant="small" tone="muted">
                        {uiText(
                          remoteIdle()
                            ? "projectDescriptionEmptyRemote"
                            : "projectDescriptionEmpty",
                        )}
                      </Label>
                    </If>
                    <Field
                      label={uiText("projectDescriptionLabel")}
                      placeholder={uiText(
                        remoteIdle()
                          ? "projectDescriptionPlaceholderRemote"
                          : "projectDescriptionPlaceholder",
                      )}
                      multiline
                      maxLength={MAX_PROJECT_DESCRIPTION}
                      value={draft()}
                      onChange={draft.set}
                      style={{
                        height: descriptionHeight,
                        paddingVertical: space[12],
                        backgroundColor: c().surface,
                      }}
                    />
                    <If when={draftFailure()}>
                      {(why) => <CalloutLine failure={why()} />}
                    </If>
                    <If when={dirty()}>
                      <View
                        style={{
                          ...row,
                          gap: space[8],
                          justifyContent: "flex-end",
                          alignItems: "center",
                        }}
                      >
                        <Button
                          label={uiText("cancel")}
                          size={control.md}
                          disabled={saving()}
                          onPress={() => {
                            draft.set(saved());
                            draftFailure.set(undefined);
                          }}
                        />
                        <Button
                          label={uiText("save")}
                          tone="primary"
                          size={control.md}
                          busy={saving()}
                          onPress={() => void saveDescription()}
                        />
                      </View>
                    </If>
                  </View>

                  {/* What it is */}
                  <View
                    style={{
                      ...row,
                      gap: space[32],
                      flexWrap: "wrap",
                      rowGap: space[16],
                    }}
                  >
                    <Fact
                      label={uiText("projectType")}
                      value={
                        project().git === true
                          ? uiText("projectKindGit")
                          : uiText("projectKindFolder")
                      }
                    />
                    <Fact
                      label={uiText("projectActivity")}
                      value={relativeTime(activityOf(project()))}
                    />
                    <Fact
                      label={uiText("projectHostFact")}
                      value={remote()?.name ?? uiText("projectThisMachine")}
                    />
                  </View>

                  {/* How its tasks stand: on a host that has a board */}
                  <If when={features.tasks()}>
                    <View style={{ gap: space[12] }}>
                      <View
                        style={{
                          ...row,
                          alignItems: "baseline",
                          gap: space[8],
                        }}
                      >
                        <Label weight={weight.strong}>
                          {uiText("projectTasksByStatus")}
                        </Label>
                        <Label variant="small" tone="muted">
                          {onBoard()}
                        </Label>
                        <View style={{ flex: 1 }} />
                        <Button
                          label={uiText("projectSeeTasks")}
                          tone="ghost"
                          size={control.md}
                          onPress={() => changeTab("tasks")}
                        />
                      </View>
                      <View style={{ ...row, flexWrap: "wrap", gap: space[8] }}>
                        <Each of={counts()} key={(entry) => entry.status}>
                          {(entry) => (
                            <StatusTile
                              status={entry().status}
                              count={entry().count}
                              onPress={() => changeTab("tasks")}
                            />
                          )}
                        </Each>
                      </View>
                      <If when={onBoard() === 0}>
                        <Label variant="small" tone="muted">
                          {uiText(
                            remoteIdle()
                              ? "projectRemoteNoTasks"
                              : "projectNoTasksYet",
                          )}
                        </Label>
                      </If>
                    </View>
                  </If>
                </View>
              </SmoothScroll>
            }
          >
            <ProjectGroups
              phone={phone()}
              groups={groups()}
              onOpen={props.onOpenConversation}
              onNewGroup={props.onNewGroup}
            />
          </If>
        }
      >
        <TaskWorkspace
          layout={props.layout}
          projectId={project().id}
          taskId={props.taskId}
          onOpen={props.onOpenTask}
          onRelatedTask={props.onRelatedTask}
          onClose={props.onCloseTask}
          canCreate={runsThere()}
          onCreate={props.onCreateTask}
        />
      </If>
      <If when={dialog() === "rename"}>
        <FieldDialog
          title={uiText("renameProjectTitle")}
          label={uiText("projectName")}
          value={renamed()}
          phone={phone()}
          busy={renaming()}
          valid={nameValid()}
          selectAll
          error={failure()?.text}
          onChange={renamed.set}
          onSave={() => void rename()}
          onClose={() => {
            dialog.set("");
            failure.set(undefined);
          }}
        />
      </If>
      <If when={dialog() === "remove"}>
        <ConfirmDialog
          title={uiText("projectRemoveTitle")}
          description={uiText("projectRemoveDescription")}
          confirmLabel={uiText("projectRemove")}
          tone="plain"
          phone={phone()}
          busy={removing()}
          error={failure()?.text}
          onConfirm={() => void archive(true)}
          onClose={() => {
            dialog.set("");
            failure.set(undefined);
          }}
        />
      </If>
    </View>
  );
}

/** A refusal as a line, with what the machine said under it. */
function CalloutLine(props: { failure: ProjectFailure }) {
  return (
    <Callout
      tone="danger"
      inline
      title={props.failure.text}
      description={props.failure.detail}
    />
  );
}

/** A fact in a line: what it is, muted, then what it says. */
function Fact(props: { label: string; value: string }) {
  return (
    <View style={{ gap: space[2] }}>
      <Label variant="caption" tone="muted">
        {props.label}
      </Label>
      <Label variant="small" tone="mutedInk" lines={1}>
        {props.value}
      </Label>
    </View>
  );
}

/**
 * The groups made in a project (its Groups tab): each with what was said last in it and who is
 * in it, opened by a press; a group is made from here too, in this project.
 */
function ProjectGroups(props: {
  phone: boolean;
  groups: ConversationSummary[];
  onOpen: (id: string) => void;
  onNewGroup: () => void;
}) {
  const host = useHost();
  const c = colors();
  const agentName = (id: string) => host.agent(id)?.name ?? id;
  return (
    <View
      style={{
        width: "100%",
        maxWidth: overviewWidth,
        gap: space[16],
        paddingHorizontal: props.phone ? space[16] : space[24],
        paddingTop: space[24],
        paddingBottom: space[32],
      }}
    >
      <View style={{ ...row, alignItems: "center", gap: space[8] }}>
        <Button
          label={uiText("projectNewGroup")}
          tone="primary"
          icon="plus"
          size={props.phone ? control.touch : control.md}
          onPress={props.onNewGroup}
        />
      </View>
      <If when={props.groups.length === 0}>
        <Label variant="small" tone="muted">
          {uiText("projectGroupsEmpty")}
        </Label>
      </If>
      <View style={{ borderWidth: 1, borderColor: c().border }}>
        <Each of={props.groups} key={(one) => one.id}>
          {(one, index) => (
            <View
              role="button"
              accessibilityLabel={one().name}
              accessibilityDescription={one().preview}
              accessibilityState={{ disabled: one().archived }}
              onPress={() => props.onOpen(one().id)}
              hoverStyle={{ backgroundColor: c().selected }}
              focusVisibleStyle={focusRing(c(), "inset")}
              style={{
                ...row,
                alignItems: "center",
                minHeight: space[48],
                paddingHorizontal: space[12],
                paddingVertical: space[8],
                gap: space[12],
                borderTopWidth: index() === 0 ? 0 : 1,
                borderColor: c().border,
                cursor: "pointer",
                opacity: one().archived ? opacity.disabled : 1,
              }}
            >
              <Icon name="folder" size={icon.md} tone="muted" />
              <View style={{ ...grow, minWidth: 0, gap: space[2] }}>
                <Label weight={weight.strong} lines={1}>
                  {one().name}
                </Label>
                <Label variant="small" tone="muted" lines={1}>
                  {one().preview || uiText("projectGroupsNoMessages")}
                </Label>
              </View>
              <Label variant="caption" tone="muted" lines={1}>
                {uiText("projectGroupsMembers", {
                  count: one().participants.length,
                })}
              </Label>
            </View>
          )}
        </Each>
      </View>
    </View>
  );
}

/** How many of the project's tasks are in a status: a box that opens the tasks on its tab. */
function StatusTile(props: {
  status: BoardTaskStatus;
  count: number;
  onPress: () => void;
}) {
  const c = colors();
  const empty = () => props.count === 0;
  return (
    <View
      role="button"
      accessibilityLabel={`${statusName(props.status)} ${props.count}`}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: c().selected }}
      style={{
        // Six in a row where there is room, three where there is not.
        flex: "1 1 104px",
        minWidth: 0,
        gap: space[4],
        paddingHorizontal: space[12],
        paddingVertical: space[12],
        borderWidth: 1,
        borderColor: c().border,
        backgroundColor: c().surface,
        cursor: "pointer",
        opacity: empty() ? opacity.muted : 1,
      }}
    >
      <View style={{ ...row, gap: space[4], alignItems: "center" }}>
        <TaskGlyph status={props.status} size={icon.sm} />
        <Label variant="caption" tone="muted" lines={1}>
          {statusName(props.status)}
        </Label>
      </View>
      <Label variant="title" weight={weight.strong}>
        {props.count}
      </Label>
    </View>
  );
}
