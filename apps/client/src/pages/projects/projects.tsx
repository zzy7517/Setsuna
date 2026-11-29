import type { ProjectView } from "@eta/client-contracts";
import type { JSX, Signal, ViewStyle } from "nsh";
import type { Layout } from "../../components";
import type { EmptyAction } from "../../components/empty-state";
import { computed, effect, signal, View } from "nsh";
import {
  Button,
  colors,
  Field,
  focusRing,
  grow,
  Header,
  Icon,
  Label,
  row,
  textFaces,
  textStyle,
} from "../../components";
import { EmptyState } from "../../components/empty-state";
import { ListSkeleton } from "../../components/loading-skeleton";
import {
  border,
  control,
  icon,
  opacity,
  space,
  weight,
} from "../../components/tokens";
import { uiText, useText } from "../../i18n";
import { follow, relativeTime, useHost } from "../../services/host";
import { useLoadState } from "../../services/load-status";
import { sshHostOf, useSshHosts } from "../../services/ssh-hosts";
import { Segmented } from "../tasks/segmented";
import { AddProjectDialog } from "./add/add-project-dialog";
import { AddProjectMenu } from "./add/add-project-menu";
import { ProjectDetail } from "./project-detail";

type Scope = "all" | "active" | "archived";

/**
 * What a project is to the list: its tasks and its last change. A host that says nothing of
 * them (eta's) leaves a project with no tasks and its last change at its own.
 */
const doneOf = (project: ProjectView) => project.tasks?.done ?? 0;
const totalOf = (project: ProjectView) => project.tasks?.total ?? 0;
const activityOf = (project: ProjectView) =>
  project.lastActivityAt ?? project.updatedAt;
/** What kind of directory it is, as the list says it. */
const kindOf = (project: ProjectView) =>
  project.git === true ? uiText("projectKindGit") : uiText("projectKindFolder");

/**
 * The SSH host a project is on, as the list says it (`on lab`); nothing for one on this machine.
 * The hosts are `sshHosts.list`, which a host without SSH hosts never sends.
 */
function OnHost(props: { project: ProjectView }) {
  const sshHosts = useSshHosts();
  const where = () => sshHostOf(sshHosts(), props.project.machineId);
  return (
    <If when={where()}>
      {(host) => (
        <Label
          variant="caption"
          tone="muted"
          lines={1}
          style={{ flexShrink: 0 }}
        >
          {uiText("projectOnHost", { name: host().name })}
        </Label>
      )}
    </If>
  );
}

/** The list's columns off a phone: the name has what is left of the width. */
const column = {
  path: "28%",
  type: { desktop: 112, tablet: 96 },
  tasks: { desktop: 168, tablet: 136 },
  activity: { desktop: 120, tablet: 96 },
} as const;
/** A row: one line on a computer, two on a tablet (the path under the name), three on a phone. */
const rowHeight = { desktop: 44, tablet: 56, phone: 64 } as const;
/** The header's search box on a computer. */
const searchWidth = 200;

/**
 * Projects: the list, a project's page over it, and the ways of adding one. Which of the two is
 * shown is the page's own (the address does not say), as it is for a machine in Settings.
 *
 * A task opened in a project's page is that page's: it closes when the page goes (the page does
 * it where it is left from, and here for any other change of the open project), so it does not
 * stand open in the next project's page.
 */
export function Projects(props: {
  layout: Layout;
  taskId: string;
  onOpenTask: (id: string) => void;
  onRelatedTask: (id: string) => void;
  onCloseTask: () => void;
  /** A project's page is left with its task open: the task closes, the related ones under it too. */
  onLeaveTasks: () => void;
  /** A task is being made for this project, from its page. */
  onCreateTask: (projectId: string) => void;
  /** One of a project's groups opened, as the sidebar opens one. */
  onOpenConversation: (id: string) => void;
  /** A group made in a project, from its page. */
  onNewGroup: (projectId: string) => void;
}) {
  const host = useHost();
  /** The project whose page is open, by id. */
  const open = signal("");
  /** The dialog from the empty state, which opens on its start. */
  const adding = signal(false);
  /** The list's search and scope, kept while a project's page is open over the list. */
  const list = { query: signal(""), scope: signal<Scope>("all") };
  const opened = () => host.projects().find((entry) => entry.id === open());
  /** The project whose page was shown before the last change. */
  let page = "";
  effect(() => {
    const now = open();
    const left = page;
    page = now;
    if (left !== "" && left !== now && props.taskId !== "")
      props.onLeaveTasks();
  });
  return (
    <>
      <If
        when={opened()}
        else={
          <ProjectList
            layout={props.layout}
            list={list}
            onOpen={open.set}
            onAdd={() => adding.set(true)}
            onAdded={open.set}
          />
        }
      >
        {(project) => (
          <ProjectDetail
            layout={props.layout}
            project={project()}
            taskId={props.taskId}
            onBack={() => open.set("")}
            onOpenTask={props.onOpenTask}
            onRelatedTask={props.onRelatedTask}
            onCloseTask={props.onCloseTask}
            onLeaveTasks={props.onLeaveTasks}
            onCreateTask={() => props.onCreateTask(project().id)}
            onOpenConversation={props.onOpenConversation}
            onNewGroup={() => props.onNewGroup(project().id)}
          />
        )}
      </If>
      <If when={adding()}>
        <AddProjectDialog
          layout={props.layout}
          empty
          onClose={() => adding.set(false)}
          onAdded={(id) => {
            adding.set(false);
            open.set(id);
          }}
        />
      </If>
    </>
  );
}

/** The scope choices, as the segmented control takes them. */
const scopes = () => [
  { value: "all" as Scope, label: uiText("projectScopeAll") },
  { value: "active" as Scope, label: uiText("projectScopeActive") },
  { value: "archived" as Scope, label: uiText("projectScopeArchived") },
];

/**
 * The projects as a page lists them: an agent's own directory is one, but not a project of the
 * user's. Searched by name and path, in the scope chosen, the one that changed last first.
 */
export function ProjectList(props: {
  layout: Layout;
  /** Its search and scope, which outlive it. */
  list: { query: Signal<string>; scope: Signal<Scope> };
  onOpen: (id: string) => void;
  /** The dialog from the empty state: a project is added, and its page opened. */
  onAdd: () => void;
  /** A project added from the header's menu; its page is opened. */
  onAdded: (id: string) => void;
}) {
  const host = useHost();
  const text = useText();
  const c = colors();
  const type = textFaces();
  const phone = () => props.layout === "phone";
  const tablet = () => props.layout === "tablet";
  follow(() => "projects");
  const load = useLoadState({ targets: () => ["projects"] });
  const { query, scope } = props.list;
  /** A phone's search box is shown while it is looked for. */
  const searching = signal(false);
  const all = () => host.projects().filter((entry) => entry.kind === "project");
  const listed = computed(() => {
    const words = query().trim().toLowerCase();
    return all()
      .filter(
        (entry) =>
          scope() === "all" || (scope() === "archived") === entry.archived,
      )
      .filter(
        (entry) =>
          words === "" ||
          entry.name.toLowerCase().includes(words) ||
          entry.path.toLowerCase().includes(words) ||
          entry.display.toLowerCase().includes(words),
      )
      .sort((a, b) => activityOf(b) - activityOf(a));
  });
  /** Clear what hid every project: the search, the scope, or both. */
  const noMatchActions = (): EmptyAction[] =>
    [
      query().trim()
        ? {
            label: uiText("projectsClearSearch"),
            onPress: () => query.set(""),
          }
        : undefined,
      scope() !== "all"
        ? {
            label: uiText("projectsClearScope"),
            onPress: () => scope.set("all"),
          }
        : undefined,
    ].filter((action) => action !== undefined);
  return (
    <View style={{ ...grow, backgroundColor: c().canvas }}>
      <Header
        title={text("projects")}
        count={listed().length}
        layout={props.layout}
        inset={tablet() ? space[16] : undefined}
        end={phone() ? space[8] : space[12]}
      >
        <View style={{ flex: 1 }} />
        <If when={phone()}>
          <Button
            label={uiText("projectsSearch")}
            icon="search"
            iconOnly
            tone="ghost"
            size={control.touch}
            iconSize={icon.md}
            selected={searching()}
            onPress={() => {
              searching.set(!searching());
              if (!searching()) query.set("");
            }}
          />
          <AddProjectMenu
            layout={props.layout}
            iconOnly
            tone="ghost"
            size={control.touch}
            iconSize={icon.md}
            trigger={{}}
            onAdded={props.onAdded}
          />
        </If>
        <If when={!phone()}>
          <View
            style={{
              ...row,
              width: tablet() ? searchWidth * 0.75 : searchWidth,
              height: control.sm,
              paddingHorizontal: space[8],
              gap: space[8],
              marginRight: space[8],
              flexShrink: 0,
            }}
          >
            <Icon name="search" size={icon.sm} tone="muted" />
            <Field
              label={uiText("projectsSearch")}
              placeholder={uiText("projectsSearchPlaceholder")}
              value={query()}
              onChange={query.set}
              style={{
                flex: 1,
                minWidth: 0,
                height: control.sm,
                paddingHorizontal: 0,
                paddingVertical: 0,
                borderWidth: 0,
                backgroundColor: "transparent",
                ...textStyle(type("small")),
              }}
            />
            <If when={query()}>
              <View
                role="button"
                accessibilityLabel={uiText("projectsClearSearch")}
                onPress={() => query.set("")}
                hoverStyle={{ backgroundColor: c().selected }}
                style={{
                  width: space[20],
                  height: space[20],
                  alignItems: "center",
                  justifyContent: "center",
                  cursor: "pointer",
                }}
              >
                <Icon name="close" size={icon.sm} />
              </View>
            </If>
          </View>
          <Segmented options={scopes()} value={scope()} onChange={scope.set} />
          <AddProjectMenu
            layout={props.layout}
            iconOnly={tablet()}
            tone="primary"
            trigger={{ marginLeft: space[8] }}
            onAdded={props.onAdded}
          />
        </If>
      </Header>
      <If when={phone()}>
        <View
          style={{
            flexShrink: 0,
            paddingHorizontal: space[16],
            paddingVertical: space[8],
            gap: space[8],
            borderBottomWidth: 1,
            borderColor: c().border,
          }}
        >
          <Segmented options={scopes()} value={scope()} onChange={scope.set} />
          <If when={searching()}>
            <Field
              label={uiText("projectsSearch")}
              placeholder={uiText("projectsSearchPlaceholder")}
              value={query()}
              onChange={query.set}
              autoFocus
              compact
              style={{ width: "100%", backgroundColor: c().surface }}
            />
          </If>
        </View>
      </If>
      <If
        when={listed().length && load.status() === "ready"}
        else={
          <EmptyState
            size="page"
            status={load.shown()}
            loading={<ListSkeleton label={uiText("loadingProjects")} />}
            error={{
              title: uiText("projectsDidNotLoad"),
              description: load.why(),
              retry: load.retry,
              retrying: load.retrying(),
            }}
            empty={
              all().length
                ? {
                    title: uiText("projectsNoMatchTitle"),
                    actions: noMatchActions(),
                  }
                : {
                    art: "projects",
                    title: uiText("projectsEmptyTitle"),
                    description: uiText("projectsEmptyDescription"),
                    actions: [
                      {
                        label: uiText("addProject"),
                        icon: "plus",
                        onPress: props.onAdd,
                      },
                    ],
                  }
            }
            announce={all().length > 0}
          />
        }
      >
        <If
          when={!phone()}
          else={<PhoneRows items={listed()} onOpen={props.onOpen} />}
        >
          <TableRows items={listed()} tablet={tablet()} onOpen={props.onOpen} />
        </If>
      </If>
    </View>
  );
}

/** A column's head: a caption as wide as what is under it (`flex`), or of a width of its own. */
function ColumnHead(props: {
  label: string;
  width?: number | `${number}%`;
  flex?: boolean;
  align?: "right";
}) {
  return (
    <View
      style={{
        ...(props.flex
          ? { flex: 1, minWidth: 0 }
          : {
              ...(props.width === undefined ? {} : { width: props.width }),
              flexShrink: 0,
            }),
        height: space[20],
        alignItems: props.align === "right" ? "flex-end" : "flex-start",
        justifyContent: "center",
      }}
    >
      <Label variant="caption" tone="muted" lines={1}>
        {props.label}
      </Label>
    </View>
  );
}

/**
 * How many of a project's tasks are done: a thin bar and the count beside it. With no task at
 * all it says so, and draws no bar worth a look.
 */
export function TaskProgress(props: {
  total: number;
  done: number;
  /** Its own width; else it takes what is left. */
  width?: number;
}) {
  const c = colors();
  const percent = () =>
    props.total === 0 ? 0 : Math.round((100 * props.done) / props.total);
  return (
    <View
      style={{
        ...row,
        ...(props.width === undefined
          ? { flex: 1, minWidth: 0 }
          : { width: props.width, flexShrink: 0 }),
        height: space[20],
        gap: space[8],
        alignItems: "center",
      }}
    >
      <View
        accessibilityElementsHidden
        style={{
          flex: 1,
          height: border.hair * 2,
          backgroundColor: c().border,
        }}
      >
        <View
          style={{
            width: `${percent()}%`,
            height: "100%",
            backgroundColor: c().green,
          }}
        />
      </View>
      <Label variant="small" tone="muted" lines={1} style={{ flexShrink: 0 }}>
        {props.total === 0
          ? uiText("projectNoTasks")
          : uiText("projectProgress", {
              done: props.done,
              total: props.total,
            })}
      </Label>
    </View>
  );
}

/** The project's name, and under it on the narrower layouts its path; one put away is marked. */
function NameCell(props: { project: ProjectView; path: boolean }) {
  return (
    <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
      <View style={{ ...row, gap: space[8], alignItems: "baseline" }}>
        <Label lines={1} style={{ flexShrink: 1 }}>
          {props.project.name}
        </Label>
        <If when={props.project.archived}>
          <Label variant="caption" tone="muted" style={{ flexShrink: 0 }}>
            {uiText("archivedLabel")}
          </Label>
        </If>
        <OnHost project={props.project} />
      </View>
      <If when={props.path}>
        <Label variant="small" tone="muted" lines={1}>
          {props.project.display}
        </Label>
      </If>
    </View>
  );
}

/** A row that opens the project's page: pressed as a whole, the keyboard focus ring inside it. */
function PressedRow(props: {
  label: string;
  faded?: boolean;
  onPress: () => void;
  style?: ViewStyle;
  children?: JSX.Element;
}) {
  const c = colors();
  return (
    <View
      role="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: c().selected }}
      focusVisibleStyle={focusRing(c(), "inset")}
      style={{
        ...row,
        alignItems: "center",
        gap: space[12],
        paddingHorizontal: space[16],
        borderBottomWidth: 1,
        borderColor: c().border,
        cursor: "pointer",
        opacity: props.faded ? opacity.muted : 1,
        ...props.style,
      }}
    >
      {props.children}
    </View>
  );
}

/** The list as a table (a computer): the name, the path, what it is, its tasks, when it last changed. */
function TableRows(props: {
  items: ProjectView[];
  /** A tablet has not the width for a path of its own: it goes under the name. */
  tablet: boolean;
  onOpen: (id: string) => void;
}) {
  const c = colors();
  const layout = () => (props.tablet ? "tablet" : "desktop");
  return (
    <>
      <View
        accessibilityElementsHidden
        style={{
          ...row,
          alignItems: "center",
          height: space[32],
          gap: space[12],
          paddingHorizontal: space[16],
          borderBottomWidth: 1,
          borderColor: c().border,
          backgroundColor: c().surface,
        }}
      >
        <View style={{ width: icon.lg, flexShrink: 0 }} />
        <ColumnHead label={uiText("projectName")} flex />
        <If when={!props.tablet}>
          <ColumnHead label={uiText("projectPath")} width={column.path} />
        </If>
        <ColumnHead
          label={uiText("projectType")}
          width={column.type[layout()]}
        />
        <ColumnHead
          label={uiText("projectTasks")}
          width={column.tasks[layout()]}
        />
        <ColumnHead
          label={uiText("projectActivity")}
          width={column.activity[layout()]}
          align="right"
        />
      </View>
      <Each of={props.items} key={(entry) => entry.id}>
        {(entry) => {
          const project = () => entry();
          return (
            <PressedRow
              label={project().name}
              faded={project().archived}
              style={{ height: rowHeight[layout()] }}
              onPress={() => props.onOpen(project().id)}
            >
              <View
                style={{ width: icon.lg, alignItems: "center", flexShrink: 0 }}
              >
                <Icon name="folder" size={icon.md} tone="muted" />
              </View>
              <NameCell project={project()} path={props.tablet} />
              <If when={!props.tablet}>
                <Label
                  variant="small"
                  tone="muted"
                  lines={1}
                  style={{ width: column.path, flexShrink: 0 }}
                >
                  {project().display}
                </Label>
              </If>
              <Label
                variant="small"
                tone="mutedInk"
                lines={1}
                style={{ width: column.type[layout()], flexShrink: 0 }}
              >
                {kindOf(project())}
              </Label>
              <View style={{ width: column.tasks[layout()], flexShrink: 0 }}>
                <TaskProgress
                  total={totalOf(project())}
                  done={doneOf(project())}
                />
              </View>
              <Label
                variant="small"
                tone="muted"
                lines={1}
                style={{
                  width: column.activity[layout()],
                  flexShrink: 0,
                  textAlign: "right",
                }}
              >
                {relativeTime(activityOf(project()))}
              </Label>
            </PressedRow>
          );
        }}
      </Each>
    </>
  );
}

/** The list on a phone: three lines in a row, and the tasks' bar under them. */
function PhoneRows(props: {
  items: ProjectView[];
  onOpen: (id: string) => void;
}) {
  return (
    <Each of={props.items} key={(entry) => entry.id}>
      {(entry) => {
        const project = () => entry();
        return (
          <PressedRow
            label={project().name}
            faded={project().archived}
            style={{
              alignItems: "flex-start",
              minHeight: rowHeight.phone,
              paddingVertical: space[12],
            }}
            onPress={() => props.onOpen(project().id)}
          >
            <View
              style={{
                width: icon.lg,
                height: icon.lg,
                alignItems: "center",
                justifyContent: "center",
                marginTop: space[2],
              }}
            >
              <Icon name="folder" size={icon.lg} tone="muted" />
            </View>
            <View style={{ flex: 1, minWidth: 0, gap: space[4] }}>
              <View style={{ ...row, gap: space[8], alignItems: "baseline" }}>
                <Label weight={weight.strong} lines={1} style={{ flex: 1 }}>
                  {project().name}
                </Label>
                {/* The count; with no task at all, the bar below says it once. */}
                <If when={totalOf(project()) > 0}>
                  <Label variant="small" tone="muted" style={{ flexShrink: 0 }}>
                    {`${doneOf(project())}/${totalOf(project())}`}
                  </Label>
                </If>
              </View>
              <Label variant="small" tone="muted" lines={1}>
                {project().display}
              </Label>
              <View style={{ ...row, gap: space[4], alignItems: "center" }}>
                <Label
                  variant="caption"
                  tone="muted"
                  lines={1}
                  style={{ flexShrink: 1 }}
                >
                  {[
                    kindOf(project()),
                    relativeTime(activityOf(project())),
                    ...(project().archived ? [uiText("archivedLabel")] : []),
                  ].join(" · ")}
                </Label>
                <OnHost project={project()} />
              </View>
              <TaskProgress
                total={totalOf(project())}
                done={doneOf(project())}
              />
            </View>
          </PressedRow>
        );
      }}
    </Each>
  );
}
