import type {
  AttachmentView,
  BoardTaskDetail,
  TaskDependencyView,
  TaskRunView,
} from "@eta/client-contracts";
import type { Layout, TextVariant } from "../../components";
import type { RunDoing } from "./run-log";
import type { TaskDetailState } from "./task-detail-state";
import { signal, untracked, View, windowSize } from "nsh";
import {
  chatWidthPreference,
  desktopSidebarCollapsed,
  ensureChatWidth,
} from "../../app/appearance-preferences";
import { paneWidth } from "../../app/pane-width";
import {
  Button,
  colors,
  Field,
  focusRing,
  grow,
  Icon,
  Label,
  PaneHandle,
  row,
  textFaces,
  textStyle,
} from "../../components";
import {
  chatText,
  sendShortcut,
  shownMentions,
} from "../../components/eta-editor";
import { StatusDot } from "../../components/status-dot";
import { control, icon, radius, space, weight } from "../../components/tokens";
import { uiText } from "../../i18n";
import { useAgentMentions } from "../../services/agent-mentions";
import { relativeTime, useHost } from "../../services/host";
import { useSshHosts } from "../../services/ssh-hosts";
import {
  MachineLinkNote,
  machineLinkOf,
  machineLinkWhat,
} from "../hosts/machine-link";
import { TaskActivity } from "./activity";
import { actorLabel } from "./creator";
import {
  NeighbourStrip,
  Prerequisites,
  Subtasks,
  TaskLink,
} from "./dependencies";
import { createDescription, DescriptionBox } from "./description-box";
import { runLine, taskMoment, taskWhen } from "./facts";
import {
  activeTaskRun,
  liveRuns,
  runClock,
  runDoingText,
  runElapsed,
  runOrdinal,
  runTitle,
} from "./run-log";
import { statusName, TaskGlyph } from "./status";
import {
  cardStyle,
  descriptionRoom,
  pageRowHeight,
  PartTitle,
  standingOf,
} from "./page-bits";
import { TabletOverview } from "./tablet-overview";
import { TaskCommentBox, TaskFields, TaskRail } from "./task-fields";
import {
  chatColumnCap,
  formatJumpCount,
  readingColumnWidth,
  restingColumn,
} from "./reading-column";
import { TaskPageScroll } from "./task-page-scroll";
import { PhoneRunTokens, TaskUsageSection } from "./usage-section";

/** The chat width the desktop column stops at. A full setting has no pixel cap. */
function taskChatCap(): number | undefined {
  ensureChatWidth();
  return chatColumnCap(chatWidthPreference(), desktopSidebarCollapsed());
}

/** Who works in a run, by name: the agent mentioned into it, or the executor. */
function useRunName(state: TaskDetailState) {
  const host = useHost();
  return (run: TaskRunView) =>
    (run.agentId === null
      ? state.executor()?.name
      : host.agent(run.agentId)?.name) ?? uiText("executor");
}

/**
 * The link to the machine of the task's active run, where it is down: what runs there goes on
 * all the same, and the task says so over its runs.
 */
function useRunLink(item: () => BoardTaskDetail) {
  const sshHosts = useSshHosts();
  return () => {
    const active = liveRuns(item()).filter((line) => activeTaskRun(line.run));
    // One under way says so for all; one that has not begun waits for the link instead.
    const line = active.find((one) => one.run.status !== "queued") ?? active[0];
    if (!line) return undefined;
    const link = machineLinkOf(sshHosts(), line.run.machineId);
    return link && { link, what: machineLinkWhat(line.run) };
  };
}

/**
 * What is going on the task, on the phone's page: one box per run (the executor working, an agent
 * mentioned on the task answering), each opening that run's own log.
 */
function RunSummary(props: { item: BoardTaskDetail; state: TaskDetailState }) {
  const c = colors();
  const { log, stop, submitting } = props.state;
  const name = useRunName(props.state);
  const lines = () => liveRuns(props.item);
  const now = runClock(() => lines().some((line) => activeTaskRun(line.run)));
  const link = useRunLink(() => props.item);
  const caption = (entry: TaskRunView, doing: RunDoing) => {
    // The card's title says whose run it is and its chevron that it opens the log, so the line
    // under it says only which run and how long: on a phone it has one line of room.
    const which = runOrdinal(props.item.runs, entry);
    return doing === "delivered"
      ? `${which} · ${uiText("taskRunCompletedIn", { time: runElapsed(entry) })}`
      : `${which} · ${runElapsed(entry, now())}`;
  };
  return (
    <If when={lines().length ? lines() : undefined}>
      {(list) => (
        <View style={{ gap: space[8] }}>
          <If when={link()}>
            {(one) => <MachineLinkNote link={one().link} what={one().what} />}
          </If>
          <Each of={list()} key={(line) => line.run.id}>
            {(line) => (
              <View
                style={{
                  ...cardStyle(),
                  ...row,
                  alignItems: "center",
                  paddingVertical: space[8],
                  paddingRight: space[8],
                  gap: space[8],
                }}
              >
                {/* Delivered: waiting for the user; going: the run's own blue. */}
                <View style={{ width: space[20], alignItems: "center" }}>
                  <StatusDot
                    color={
                      line().doing === "delivered" ? c().warning : c().blue
                    }
                  />
                </View>
                <View
                  role="button"
                  accessibilityLabel={`${uiText("executionLog")} · ${name(line().run)}`}
                  hoverStyle={{ backgroundColor: c().selected }}
                  focusVisibleStyle={focusRing(c(), "inset")}
                  style={{
                    ...row,
                    flex: 1,
                    minWidth: 0,
                    paddingVertical: space[4],
                    gap: space[8],
                    borderRadius: radius.sm,
                    cursor: "pointer",
                  }}
                  onPress={() => log.set(line().run)}
                >
                  <View style={{ flex: 1, gap: space[2] }}>
                    <Label variant="small" weight={weight.strong}>
                      {runDoingText(line().doing, name(line().run))}
                    </Label>
                    <Label variant="caption" tone="muted">
                      {caption(line().run, line().doing)}
                    </Label>
                  </View>
                  <Icon name="right" size={icon.md} tone="muted" />
                </View>
                <If when={activeTaskRun(line().run)}>
                  <Button
                    label={uiText("stop")}
                    disabled={submitting()}
                    onPress={() => stop(line().run)}
                  />
                </If>
              </View>
            )}
          </Each>
        </View>
      )}
    </If>
  );
}

/** One run on the phone's task page: its state and how long, the whole row opening its log. */
function RunRow(props: {
  run: TaskRunView;
  runs: TaskRunView[];
  taskId: string;
  /** The first row of the card the runs are listed in: the card's edge is above it. */
  first: boolean;
  executor: string;
  onPress: () => void;
}) {
  const c = colors();
  const host = useHost();
  const active = () => activeTaskRun(props.run);
  const state = () =>
    props.run.status === "queued"
      ? uiText("queued")
      : active()
        ? uiText("running")
        : props.run.status === "completed"
          ? uiText("completed")
          : props.run.status === "failed"
            ? uiText("failed")
            : uiText("taskRunStopped");
  return (
    <View
      role="button"
      accessibilityLabel={uiText("executionLog")}
      onPress={props.onPress}
      activeStyle={{ backgroundColor: c().selected }}
      style={{
        ...row,
        height: control.touch,
        gap: space[8],
        borderTopWidth: props.first ? 0 : 1,
        borderColor: c().border,
        cursor: "pointer",
      }}
    >
      <View style={{ marginHorizontal: space[12] }}>
        <StatusDot
          color={
            active()
              ? c().blue
              : props.run.status === "completed"
                ? c().green
                : props.run.status === "failed"
                  ? c().red
                  : c().muted
          }
        />
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
        <Label variant="small" lines={1}>
          {runTitle(
            props.runs,
            props.run,
            (props.run.agentId && host.agent(props.run.agentId)?.name) ||
              props.executor,
          )}
        </Label>
        <Label variant="caption" lines={1} tone={active() ? "blue" : "muted"}>
          {`${state()} · ${runElapsed(props.run)}`}
        </Label>
      </View>
      <PhoneRunTokens
        taskId={props.taskId}
        runId={props.run.id}
        session={props.run.sessionId}
      />
      <Icon name="right" size={icon.md} tone="muted" />
    </View>
  );
}

/**
 * What is going on the task, above the reply box on desktop and tablet: one line per run, as on the
 * web (the executor working, an agent mentioned on the task answering), each with its own clock,
 * log and stop.
 */
export function RunLine(props: {
  item: BoardTaskDetail;
  state: TaskDetailState;
  tablet?: boolean;
}) {
  const c = colors();
  const { log, stop, submitting } = props.state;
  const name = useRunName(props.state);
  const lines = () => liveRuns(props.item);
  const now = runClock(() => lines().some((line) => activeTaskRun(line.run)));
  const link = useRunLink(() => props.item);
  return (
    <If when={lines().length ? lines() : undefined}>
      {(list) => (
        <View
          style={{ gap: space[4], paddingBottom: props.tablet ? 0 : space[8] }}
        >
          <If when={link()}>
            {(one) => <MachineLinkNote link={one().link} what={one().what} />}
          </If>
          <Each of={list()} key={(line) => line.run.id}>
            {(line) => (
              <View
                style={{
                  ...row,
                  justifyContent: "space-between",
                  gap: space[8],
                }}
              >
                <View
                  style={{
                    ...row,
                    gap: props.tablet ? space[8] : space[4],
                    flex: 1,
                    minWidth: 0,
                  }}
                >
                  <If when={line().doing !== "delivered"}>
                    <Icon
                      name="spinner"
                      size={props.tablet ? icon.md : icon.sm}
                      tone="muted"
                    />
                  </If>
                  <If when={!props.tablet && line().doing === "delivered"}>
                    <StatusDot color={c().warning} />
                  </If>
                  <Label variant="caption" weight={weight.strong} lines={1}>
                    {runDoingText(line().doing, name(line().run))}
                  </Label>
                  <If when={activeTaskRun(line().run)}>
                    <View style={{ ...row, gap: space[4] }}>
                      <Label variant="caption" tone="faint">
                        ·
                      </Label>
                      <Label variant="caption" tone="muted">
                        {runElapsed(line().run, now())}
                      </Label>
                    </View>
                  </If>
                </View>
                <View
                  style={{ ...row, gap: props.tablet ? space[8] : space[12] }}
                >
                  <View
                    role="button"
                    accessibilityLabel={`${uiText("executionLog")} · ${name(line().run)}`}
                    onPress={() => log.set(line().run)}
                    style={{ cursor: "pointer" }}
                  >
                    <Label variant="caption" tone="muted">
                      {uiText("executionLog")}
                    </Label>
                  </View>
                  <If when={activeTaskRun(line().run)}>
                    <View
                      role="button"
                      accessibilityLabel={`${uiText("stop")} · ${name(line().run)}`}
                      accessibilityState={{ disabled: submitting() }}
                      onPress={() => {
                        if (!submitting()) stop(line().run);
                      }}
                      style={{ ...row, gap: space[4], cursor: "pointer" }}
                    >
                      <Icon name="stop" size={icon.sm} />
                      <Label variant="caption" weight={weight.strong}>
                        {uiText("stop")}
                      </Label>
                    </View>
                  </If>
                </View>
              </View>
            )}
          </Each>
        </View>
      )}
    </If>
  );
}

/** A task's page on desktop: what is read in the middle, its facts in the rail beside it. */
function DesktopOverview(props: {
  item: BoardTaskDetail;
  onTask: (id: string) => void;
  state: TaskDetailState;
}) {
  const agentMentions = useAgentMentions();
  const host = useHost();
  const c = colors();
  const type = textFaces();
  const {
    activity,
    cancelling,
    describing,
    editDescription,
    editTitle,
    executor,
    renaming,
    replacing,
    resolveBlock,
    saveDescription,
    saveTitle,
    search,
    submitting,
  } = props.state;
  const item = () => props.item;
  const parent = () => !!item().children?.length;
  /** The status' own colour, for the first word of the line under the title. */
  const statusTone = () =>
    item().status === "in_progress"
      ? "blue"
      : item().status === "in_review" && !parent()
        ? "warning"
        : item().status === "done"
          ? "green"
          : "mutedInk";
  const standing = () => standingOf(item(), executor());
  /** The page row, column and rail together. 70% of this is the reading column. */
  const frame = signal(0);
  /** Entries that arrived while the reader was away from the newest round. */
  const fresh = signal(0);
  let jumpToEnd = () => {};
  const columnWidth = () =>
    readingColumnWidth(frame() || windowSize().width, taskChatCap());
  return (
    <View
      testID="task-frame"
      onLayout={({ bounds }) => frame.set(bounds.size.width)}
      style={{ ...row, ...grow, alignItems: "stretch" }}
    >
      <View style={{ ...grow, minWidth: 0 }}>
        <View style={{ ...grow, position: "relative", minHeight: 0 }}>
          <TaskPageScroll
            taskId={item().id}
            entries={activity().length}
            jump={false}
            onFresh={fresh.set}
            bindStick={(stick) => {
              jumpToEnd = stick;
            }}
          >
            <View
              testID="task-column"
              style={{
                width: "100%",
                maxWidth: columnWidth(),
                alignSelf: "center",
                paddingTop: space[24],
                paddingHorizontal: space[32],
                paddingBottom: space[32],
              }}
            >
              <View style={{ gap: space[32] }}>
                <View style={{ gap: space[8] }}>
                  <Label variant="caption" tone="muted">
                    {parent()
                      ? uiText("parentCreatedBy", {
                          number: item().number,
                          name: actorLabel(item().createdBy, host.agent),
                        })
                      : uiText("createdBy", {
                          number: item().number,
                          value2: "",
                          value3: actorLabel(item().createdBy, host.agent),
                          relativeTime: taskMoment(item().createdAt),
                          value5: item().ancestors?.at(-1)
                            ? ` · ${uiText("taskPartOf", {
                                number: item().ancestors!.at(-1)!.number,
                                title: item().ancestors!.at(-1)!.title,
                              })}`
                            : "",
                        })}
                  </Label>
                  <View
                    style={{ ...row, alignItems: "center", gap: space[12] }}
                  >
                    <TaskGlyph status={item().status} size={icon.lg} />
                    <If
                      when={renaming()}
                      else={
                        <View
                          role="button"
                          accessibilityLabel={uiText("changeTitle")}
                          onPress={() => {
                            editTitle.set(item().title);
                            renaming.set(true);
                          }}
                          style={{ flex: 1, minWidth: 0, cursor: "text" }}
                        >
                          <Label variant="title" weight={weight.strong}>
                            {item().title}
                          </Label>
                        </View>
                      }
                    >
                      <Field
                        label={uiText("changeTitle")}
                        value={editTitle()}
                        onChange={editTitle.set}
                        onSubmit={saveTitle}
                        onBlur={saveTitle}
                        inputRef={(ref) => queueMicrotask(() => ref.focus())}
                        style={{
                          flex: 1,
                          minWidth: 0,
                          height: space[32],
                          paddingHorizontal: space[8],
                          borderColor: c().ink,
                          ...textStyle(type("title")),
                          fontWeight: weight.strong,
                        }}
                      />
                    </If>
                  </View>
                  <View
                    style={{
                      ...row,
                      flexWrap: "wrap",
                      alignItems: "center",
                      columnGap: space[8],
                    }}
                  >
                    <Label
                      variant="small"
                      weight={weight.strong}
                      tone={statusTone()}
                    >
                      {standing()[0]}
                    </Label>
                    <Each of={standing().slice(1)} key={(part) => part}>
                      {(part) => (
                        <View
                          style={{
                            ...row,
                            alignItems: "center",
                            gap: space[8],
                          }}
                        >
                          <Label variant="small" tone="faint">
                            ·
                          </Label>
                          <Label variant="small" tone="muted" lines={1}>
                            {part()}
                          </Label>
                        </View>
                      )}
                    </Each>
                  </View>
                </View>
                <RunLine item={item()} state={props.state} />
                <Prerequisites
                  item={item()}
                  compact
                  submitting={submitting()}
                  onResolve={() => resolveBlock()}
                  onReplace={() => {
                    search.set("");
                    replacing.set(true);
                  }}
                  onCancel={() => cancelling.set(true)}
                  onTask={props.onTask}
                />
                <If when={parent()}>
                  <Subtasks item={item()} onTask={props.onTask} />
                </If>
                <If
                  when={
                    describing() ||
                    item().description ||
                    (item().descriptionAttachments?.length ?? 0) > 0
                  }
                >
                  {/* Read, a description is prose on the page, not a card: the box comes with its editor. */}
                  <View
                    style={{
                      ...(describing() ? cardStyle() : {}),
                      paddingHorizontal: describing() ? space[24] : 0,
                      paddingVertical: describing() ? space[16] : 0,
                    }}
                  >
                    <If
                      when={!describing()}
                      else={
                        <DescriptionEditor
                          value={editDescription()}
                          attachments={item().descriptionAttachments}
                          taskId={item().id}
                          disabled={submitting()}
                          onCancel={() => describing.set(false)}
                          onSave={saveDescription}
                        />
                      }
                    >
                      <View style={{ gap: space[16] }}>
                        <chatText.View
                          plugins={[shownMentions(), descriptionRoom()]}
                          text={{
                            text: item().description,
                            mentions: agentMentions(),
                          }}
                          label={uiText("description")}
                          variant="body"
                        />
                        <View
                          role="button"
                          accessibilityLabel={uiText("editDescription")}
                          hoverStyle={{ backgroundColor: c().selected }}
                          focusVisibleStyle={focusRing(c())}
                          onPress={() => {
                            editDescription.set(item().description);
                            describing.set(true);
                          }}
                          style={{
                            ...row,
                            alignSelf: "flex-start",
                            gap: space[4],
                            paddingHorizontal: space[4],
                            marginLeft: -space[4],
                            borderRadius: radius.sm,
                            cursor: "pointer",
                          }}
                        >
                          <Icon name="pencil" size={icon.sm} tone="muted" />
                          <Label variant="caption" tone="muted">
                            {uiText("editDescription")}
                          </Label>
                        </View>
                      </View>
                    </If>
                  </View>
                </If>
                <If when={!parent()}>
                  <NeighbourStrip item={item()} onTask={props.onTask} />
                </If>
                <TaskUsageSection item={item()} layout="desktop" />
                <View style={{ gap: space[8] }}>
                  <PartTitle title={uiText("activity")} />
                  <View
                    style={{
                      ...cardStyle(),
                      paddingHorizontal: space[20],
                      paddingTop: space[8],
                      paddingBottom: space[12],
                    }}
                  >
                    <TaskActivity
                      heading="bare"
                      entries={activity()}
                      runs={item().runs}
                      createdBy={item().createdBy}
                      onLog={(run) => props.state.log.set(run)}
                      onTask={props.onTask}
                    />
                  </View>
                </View>
              </View>
            </View>
          </TaskPageScroll>
          <View
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              bottom: 0,
              height: space[16],
              pointerEvents: "none",
              backgroundImage: `linear-gradient(0deg, ${c().canvas} 0%, ${c().canvas}00 100%)`,
            }}
          />
        </View>
        <View
          style={{
            width: "100%",
            maxWidth: columnWidth(),
            alignSelf: "center",
            paddingHorizontal: space[32],
            paddingBottom: space[16],
            gap: space[8],
            backgroundColor: c().canvas,
          }}
        >
          <If when={fresh() > 0}>
            <View
              testID="jump-latest"
              style={{ ...row, justifyContent: "flex-end" }}
            >
              <Button
                icon="down"
                label={uiText("jumpToLatest", {
                  count: formatJumpCount(fresh()),
                })}
                onPress={() => jumpToEnd()}
              />
            </View>
          </If>
          <TaskCommentBox state={props.state} />
        </View>
      </View>
      <View
        style={{
          width: paneWidth("task"),
          borderLeftWidth: 1,
          borderColor: c().border,
          flexShrink: 0,
        }}
      >
        <TaskRail item={item()} state={props.state} onTask={props.onTask} />
        <PaneHandle pane="task" />
      </View>
    </View>
  );
}

export function TaskOverview(props: {
  item: BoardTaskDetail;
  layout: Layout;
  docked?: boolean;
  onTask: (id: string) => void;
  state: TaskDetailState;
}) {
  const agentMentions = useAgentMentions();
  const host = useHost();
  const c = colors();
  const {
    activity,
    cancelling,
    describing,
    editDescription,
    executor,
    log,
    phone,
    replacing,
    resolveBlock,
    saveDescription,
    search,
    side,
    status,
    stop,
    submitting,
  } = props.state;
  const runName = useRunName(props.state);
  const item = () => props.item;
  const parent = () => !!item().subtasks?.total;
  const partOf = () => {
    const up = item().ancestors?.at(-1);
    if (!up) return "";
    return phone()
      ? ` · ${uiText("taskPartOf", { number: up.number, title: up.title })}`
      : ` · Part of #${up.number}`;
  };
  const standing = () => standingOf(item(), executor());
  const statusTone = () =>
    item().status === "in_progress"
      ? "blue"
      : item().status === "in_review"
        ? parent()
          ? "mutedInk"
          : "warning"
        : item().status === "done"
          ? "green"
          : "mutedInk";
  const prerequisiteState = (edge: TaskDependencyView) => {
    if (edge.status === "cancelled" || edge.state === "cancelled")
      return uiText("taskEdgeCancelled");
    if (edge.status === "done") return uiText("taskEdgeDone");
    if (edge.state === "resolved") return uiText("taskEdgeDelivered");
    if (edge.status === "in_progress") {
      const task = host.tasks().find((other) => other.id === edge.taskId);
      return task ? runLine(task, host) : uiText("running");
    }
    return statusName(edge.status);
  };
  return (
    <If
      when={props.layout !== "tablet" || props.docked}
      else={
        <TabletOverview
          item={item()}
          onTask={props.onTask}
          state={props.state}
        />
      }
    >
      <If
        when={!side()}
        else={
          <DesktopOverview
            item={item()}
            onTask={props.onTask}
            state={props.state}
          />
        }
      >
        <View style={{ ...row, ...grow, alignItems: "stretch" }}>
          <TaskPageScroll
            taskId={item().id}
            scrollbar={false}
            entries={activity().length}
          >
            <View
              testID="task-column"
              style={{
                paddingHorizontal: phone() ? space[16] : space[20],
                paddingTop: phone() ? space[16] : space[12],
                paddingBottom: phone() ? space[16] : space[20],
                width: "100%",
                maxWidth: restingColumn,
                alignSelf: "center",
                gap: phone() ? space[24] : space[16],
              }}
            >
              <View style={{ gap: space[8] }}>
                {/* On a phone the line has one row of room: that it is a parent, its subtasks say below. */}
                <Label variant="caption" tone="muted">
                  {uiText("createdBy", {
                    number: item().number,
                    value2:
                      !phone() && item().subtasks?.total ? " · Parent" : "",
                    value3: actorLabel(item().createdBy, host.agent),
                    relativeTime: phone()
                      ? taskWhen(item().createdAt)
                      : relativeTime(item().createdAt),
                    value5: partOf(),
                  })}
                </Label>
                <View style={{ ...row, alignItems: "center", gap: space[12] }}>
                  <TaskGlyph
                    status={item().status}
                    size={phone() ? icon.lg : icon.md}
                  />
                  <TitleInPlace
                    title={item().title}
                    state={props.state}
                    variant="title"
                    weight={weight.strong}
                  />
                </View>
                <If when={phone()}>
                  {/* The status is changed from the line that says it: a press opens the sheet. */}
                  <View
                    role={parent() ? undefined : "button"}
                    accessibilityLabel={
                      parent() ? undefined : uiText("changeStatus")
                    }
                    onPress={parent() ? undefined : () => status.set(true)}
                    hoverStyle={
                      parent() ? undefined : { backgroundColor: c().selected }
                    }
                    focusVisibleStyle={parent() ? undefined : focusRing(c())}
                    style={{
                      ...row,
                      alignSelf: "flex-start",
                      flexWrap: "wrap",
                      alignItems: "center",
                      columnGap: space[8],
                      marginLeft: -space[8],
                      paddingHorizontal: space[8],
                      borderRadius: radius.sm,
                    }}
                  >
                    <Label
                      variant="small"
                      weight={weight.strong}
                      tone={statusTone()}
                    >
                      {standing()[0]}
                    </Label>
                    <Each of={standing().slice(1)} key={(part) => part}>
                      {(part) => (
                        <View
                          style={{
                            ...row,
                            alignItems: "center",
                            gap: space[8],
                          }}
                        >
                          <Label variant="small" tone="faint">
                            ·
                          </Label>
                          <Label variant="small" tone="muted" lines={1}>
                            {part()}
                          </Label>
                        </View>
                      )}
                    </Each>
                  </View>
                </If>
              </View>
              <If when={phone()}>
                <RunSummary item={item()} state={props.state} />
              </If>
              <Prerequisites
                item={item()}
                submitting={submitting()}
                onResolve={() => resolveBlock()}
                onReplace={() => {
                  search.set("");
                  replacing.set(true);
                }}
                onCancel={() => cancelling.set(true)}
                onTask={props.onTask}
              />
              <If when={item().children?.length}>
                <Subtasks item={item()} phone={phone()} onTask={props.onTask} />
              </If>
              <If when={phone() && describing()}>
                <DescriptionEditor
                  phone
                  value={editDescription()}
                  attachments={item().descriptionAttachments}
                  taskId={item().id}
                  disabled={submitting()}
                  onCancel={() => describing.set(false)}
                  onSave={saveDescription}
                />
              </If>
              <If
                when={
                  phone() &&
                  !describing() &&
                  !item().description.trim() &&
                  !(item().descriptionAttachments?.length ?? 0)
                }
              >
                <EditDescriptionLink
                  iconSize={icon.sm}
                  onPress={() => {
                    editDescription.set("");
                    describing.set(true);
                  }}
                />
              </If>
              <If
                when={
                  (item().description ||
                    (item().descriptionAttachments?.length ?? 0) > 0) &&
                  !(phone() && describing())
                }
              >
                <View
                  style={{
                    ...cardStyle(),
                    paddingHorizontal: phone() ? space[16] : space[20],
                    paddingVertical: space[16],
                    gap: space[12],
                  }}
                >
                  <chatText.View
                    plugins={[shownMentions(), descriptionRoom()]}
                    text={{
                      text: item().description,
                      mentions: agentMentions(),
                    }}
                    label={uiText("description")}
                    variant="body"
                  />
                  <If when={phone()}>
                    <EditDescriptionLink
                      iconSize={icon.sm}
                      onPress={() => {
                        editDescription.set(item().description);
                        describing.set(true);
                      }}
                    />
                  </If>
                </View>
              </If>
              <TaskUsageSection
                item={item()}
                layout={phone() ? "phone" : props.layout}
              />
              <If
                when={
                  item().waitingOn?.length ||
                  item().dependsOn?.length ||
                  item().dependents?.length
                }
              >
                <View style={{ gap: space[8] }}>
                  <PartTitle title={uiText("dependencies")} />
                  <View style={{ ...cardStyle(), overflow: "hidden" }}>
                    <Each
                      of={item().dependsOn ?? []}
                      key={(entry) => entry.taskId}
                    >
                      {(entry, index) => (
                        <TaskLink
                          onTask={props.onTask}
                          item={entry()}
                          card
                          first={index() === 0}
                          suffix={uiText("taskWaitsForIt", {
                            state: prerequisiteState(entry()),
                          })}
                          tone={
                            entry().status === "in_progress" &&
                            entry().state !== "resolved"
                              ? "blue"
                              : undefined
                          }
                        />
                      )}
                    </Each>
                    <Each
                      of={item().dependents ?? []}
                      key={(entry) => entry.taskId}
                    >
                      {(entry, index) => (
                        <TaskLink
                          onTask={props.onTask}
                          item={entry()}
                          card
                          first={index() === 0 && !item().dependsOn?.length}
                          suffix={
                            item().status === "in_review"
                              ? `${uiText("taskWaitsForThisTask")} · ${uiText("taskGoesNext")}`
                              : uiText("taskWaitsForThisTask")
                          }
                        />
                      )}
                    </Each>
                  </View>
                </View>
              </If>
              <If
                when={
                  item().runs.length &&
                  (!phone() || item().status !== "blocked")
                }
              >
                <View style={{ gap: space[8] }}>
                  <PartTitle
                    title={uiText("runs", { length: item().runs.length })}
                  />
                  <If
                    when={phone()}
                    else={
                      <View style={{ ...cardStyle(), overflow: "hidden" }}>
                        <Each of={item().runs} key={(run) => run.id}>
                          {(run, index) => (
                            <View
                              style={{
                                ...row,
                                gap: space[8],
                                height: pageRowHeight.regular,
                                paddingHorizontal: space[12],
                                borderTopWidth: index() === 0 ? 0 : 1,
                                borderColor: c().border,
                              }}
                            >
                              <Label
                                variant="small"
                                lines={1}
                                style={{ flex: 1 }}
                              >
                                {`${runTitle(item().runs, run(), runName(run()))} · ${run().status}`}
                              </Label>
                              <Button
                                label={uiText("runLog")}
                                accessibilityLabel={`${uiText("runLog")} · ${runName(run())}`}
                                end="right"
                                onPress={() => log.set(run())}
                              />
                              <If when={activeTaskRun(run())}>
                                <Button
                                  label={uiText("stop")}
                                  disabled={submitting()}
                                  onPress={() => stop(run())}
                                />
                              </If>
                            </View>
                          )}
                        </Each>
                      </View>
                    }
                  >
                    <View style={{ ...cardStyle(), overflow: "hidden" }}>
                      <Each of={item().runs} key={(run) => run.id}>
                        {(run, index) => (
                          <RunRow
                            run={run()}
                            runs={item().runs}
                            taskId={item().id}
                            first={index() === 0}
                            executor={executor()?.name ?? uiText("executor")}
                            onPress={() => log.set(run())}
                          />
                        )}
                      </Each>
                    </View>
                  </If>
                </View>
              </If>
              <View style={{ gap: space[8] }}>
                <PartTitle title={uiText("activity")} />
                <View
                  style={{
                    ...cardStyle(),
                    paddingHorizontal: phone() ? space[12] : space[16],
                    paddingVertical: space[8],
                  }}
                >
                  <TaskActivity
                    heading="bare"
                    entries={activity()}
                    runs={item().runs}
                    createdBy={item().createdBy}
                    onLog={(run) => log.set(run)}
                    onTask={props.onTask}
                  />
                </View>
              </View>
              <If when={!phone()}>
                <TaskCommentBox state={props.state} />
              </If>
              <If when={!phone() && !side() && props.docked}>
                <TaskFields item={item()} state={props.state} />
              </If>
            </View>
          </TaskPageScroll>
        </View>
      </If>
    </If>
  );
}

/**
 * The description edited in place: the WYSIWYG editor (`DescriptionBox`, 240 high, 200 on a
 * phone, scrolling inside), Cancel and Save under it. ⏎ is a new line; ⌘⏎ saves.
 */
export function DescriptionEditor(props: {
  /** The description as kept (Markdown). */
  value: string;
  /** Files the description already carries. */
  attachments?: readonly AttachmentView[];
  /** The task being edited: uploads go with `tasks.attach`. */
  taskId: string;
  disabled: boolean;
  /** The task's own agents, offered first by `@`. */
  agents?: () => readonly string[];
  /** Tablet's 24px buttons. */
  tablet?: boolean;
  phone?: boolean;
  onCancel: () => void;
  onSave: (text: string, attachments: AttachmentView[]) => void;
}) {
  const description = createDescription({
    text: untracked(() => props.value),
    attachments: untracked(() => props.attachments ?? []),
    taskId: props.taskId,
    agents: props.agents,
    onSubmit: () => save(),
  });
  function save() {
    if (props.disabled || description.tooLong()) return;
    props.onSave(description.read(), description.attachments());
  }
  const button = () =>
    props.phone
      ? { size: 32, padding: space[16] }
      : props.tablet
        ? { size: 24, padding: space[12] }
        : { size: undefined, padding: space[12] };
  return (
    <View style={{ gap: props.phone ? space[16] : space[8] }}>
      <DescriptionBox
        description={description}
        label={uiText("editDescription")}
        phone={!!props.phone}
        autoFocus
      />
      <View style={{ ...row, justifyContent: "flex-end", gap: space[8] }}>
        <Button
          label={uiText("cancel")}
          exit
          tone="ghost"
          size={button().size}
          style={{ paddingHorizontal: button().padding }}
          onPress={props.onCancel}
        />
        <Button
          label={uiText("save")}
          tone="primary"
          shortcut={props.phone ? undefined : sendShortcut}
          disabled={props.disabled || description.tooLong()}
          size={button().size}
          style={{ paddingHorizontal: button().padding }}
          onPress={save}
        />
      </View>
    </View>
  );
}

/** The muted pencil link under a description that opens it in place. */
export function EditDescriptionLink(props: {
  iconSize?: number;
  onPress: () => void;
}) {
  return (
    <View
      role="button"
      accessibilityLabel={uiText("editDescription")}
      onPress={props.onPress}
      style={{
        ...row,
        alignSelf: "flex-start",
        gap: space[4],
        cursor: "pointer",
      }}
    >
      <Icon name="pencil" size={props.iconSize ?? icon.sm} tone="muted" />
      <Label variant="caption" tone="muted">
        {uiText("editDescription")}
      </Label>
    </View>
  );
}

/** A title that turns into a field when pressed, saved on Enter or when it loses focus. */
export function TitleInPlace(props: {
  title: string;
  state: TaskDetailState;
  variant: TextVariant;
  weight: number;
}) {
  const c = colors();
  const type = textFaces();
  const { editTitle, renaming, saveTitle } = props.state;
  return (
    <If
      when={renaming()}
      else={
        <View
          role="button"
          accessibilityLabel={uiText("changeTitle")}
          onPress={() => {
            editTitle.set(props.title);
            renaming.set(true);
          }}
          style={{ flex: 1, minWidth: 0, cursor: "text" }}
        >
          <Label variant={props.variant} weight={props.weight}>
            {props.title}
          </Label>
        </View>
      }
    >
      <Field
        label={uiText("changeTitle")}
        value={editTitle()}
        onChange={editTitle.set}
        onSubmit={saveTitle}
        onBlur={saveTitle}
        inputRef={(ref) => queueMicrotask(() => ref.focus())}
        style={{
          flex: 1,
          minWidth: 0,
          height: type(props.variant).line + 8,
          paddingHorizontal: space[8],
          borderColor: c().ink,
          ...textStyle(type(props.variant)),
          fontWeight: weight.strong,
        }}
      />
    </If>
  );
}
