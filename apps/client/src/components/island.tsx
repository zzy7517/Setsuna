import type {
  BoardTaskView,
  InboxItemView,
  InteractionView,
} from "@eta/client-contracts";
import type { Accessor } from "nsh";
import { signal, View } from "nsh";
import { uiText } from "../i18n";
import {
  islandGroupKey,
  islandKindKey,
  islandPhraseKey,
  islandView,
  type IslandGroup,
  type IslandRow,
  type IslandView,
} from "../services/island";
import { Button } from "../ui/button";
import { Popover } from "../ui/popover";
import { NotificationPreferences } from "../services/notification-preferences";
import { screenInsets } from "./safe-area";
import { StatusDot } from "./status-dot";
import { Caption, Label } from "./text";
import { colors, focusRing, row } from "./theme";
import {
  border,
  control,
  layer,
  radius,
  shadow,
  space,
  weight,
} from "./tokens";

// The island (docs/DESIGN.md §17): one line at the top of the window saying what waits for the
// person and what is running, and — pressed — the few newest of those, each a press away from
// where it lives. A desktop and tablet surface: a phone's top bar has no room for it (§17). It is
// this device's, as the icon badge is: Settings › Notifications › the line at the top sends it away.
//
// The rule it speaks from is `islandView`, which is a pure function of the host's own lists; this
// file only draws it. Nothing here animates on its own: the popup's rise is `ui/popover.tsx`'s,
// and the running mark breathes on the engine (`components/status-dot.tsx`).

/** The open card's width: wide enough for a task's title beside its number. */
const islandWidth = 320;
/** Where the line stands: below the bar each page draws at the top (40) and its own 8 of air. */
const islandTop = space[48];

/** One row of the open card: the thing's title, its number, and the word for what it is. */
function IslandRowLine(props: {
  row: Accessor<IslandRow>;
  onPress: () => void;
}) {
  const c = colors();
  return (
    <View
      role="button"
      accessibilityLabel={props.row().title}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: c().selected }}
      focusVisibleStyle={focusRing(c())}
      style={{
        ...row,
        gap: space[8],
        paddingVertical: space[8],
        paddingHorizontal: space[12],
        cursor: "pointer",
      }}
    >
      <Label variant="small" lines={1} style={{ flex: 1, minWidth: 0 }}>
        {props.row().title}
      </Label>
      <If when={props.row().number}>
        <Label variant="small" tone="muted" mono>
          {props.row().number}
        </Label>
      </If>
      <Caption text={uiText(islandKindKey(props.row().kind))} />
    </View>
  );
}

function IslandGroupLines(props: {
  group: Accessor<IslandGroup>;
  onRow: (row: IslandRow) => void;
}) {
  const more = () => props.group().count - props.group().rows.length;
  return (
    <View style={{ paddingVertical: space[4] }}>
      <View
        style={{
          paddingHorizontal: space[12],
          paddingVertical: space[4],
        }}
      >
        <Caption text={uiText(islandGroupKey(props.group().phase))} />
      </View>
      <Each of={props.group().rows} key={(line) => line.id}>
        {(line) => (
          <IslandRowLine row={line} onPress={() => props.onRow(line())} />
        )}
      </Each>
      <If when={more() > 0}>
        <View
          style={{ paddingHorizontal: space[12], paddingVertical: space[4] }}
        >
          <Label variant="caption" tone="faint">
            {uiText("islandMoreRows", { count: more() })}
          </Label>
        </View>
      </If>
    </View>
  );
}

/** The card under the capsule: the groups, then the page each kind of thing lives on. */
function IslandCard(props: {
  view: IslandView;
  onRow: (row: IslandRow) => void;
  onOpenInbox: () => void;
  onOpenTasks: () => void;
}) {
  const c = colors();
  const waits = () =>
    props.view.groups.some((group) => group.phase !== "running");
  const runs = () =>
    props.view.groups.some((group) => group.phase === "running");
  return (
    <View testID="island-card">
      <Each of={props.view.groups} key={(group) => group.phase}>
        {(group) => <IslandGroupLines group={group} onRow={props.onRow} />}
      </Each>
      <View
        style={{
          ...row,
          gap: space[8],
          marginTop: space[4],
          paddingHorizontal: space[8],
          paddingVertical: space[4],
          borderTopWidth: border.hair,
          borderColor: c().border,
        }}
      >
        <If when={waits()}>
          <Button
            label={uiText("islandOpenInbox")}
            tone="ghost"
            labelTone="muted"
            onPress={props.onOpenInbox}
          />
        </If>
        <If when={runs()}>
          <Button
            label={uiText("islandOpenTasks")}
            tone="ghost"
            labelTone="muted"
            onPress={props.onOpenTasks}
          />
        </If>
      </View>
    </View>
  );
}

/**
 * The line and its card. It draws nothing when nothing waits and nothing runs, and it is not on a
 * phone. `questions`, `inbox` and `tasks` are the host's own accessors, so a new question, a row
 * archived or a run finishing moves the line where it stands.
 */
export function Island(props: {
  phone: boolean;
  questions: () => readonly InteractionView[];
  inbox: () => readonly InboxItemView[];
  tasks: () => readonly BoardTaskView[];
  onOpenConversation: (id: string) => void;
  onOpenTask: (id: string) => void;
  onOpenInbox: () => void;
  onOpenTasks: () => void;
}) {
  const c = colors();
  const insets = screenInsets();
  const notes = NotificationPreferences();
  const open = signal(false);
  const view = () =>
    islandView({
      questions: props.questions(),
      inbox: props.inbox(),
      tasks: props.tasks(),
      now: Date.now(),
    });
  const phrases = () =>
    (view()?.groups ?? []).map((group) =>
      uiText(islandPhraseKey(group.phase), { count: group.count }),
    );
  const lead = () => phrases()[0] ?? "";
  const rest = () => phrases().slice(1).join(" · ");
  /** The mark's colour: the colour of the state the line speaks for (DESIGN §9). */
  const mark = () => {
    const phase = view()?.lead.phase;
    if (phase === "needs-you") return c().red;
    if (phase === "review") return c().warning;
    return c().blue;
  };
  const openRow = (line: IslandRow) => {
    open.set(false);
    if (line.taskId) props.onOpenTask(line.taskId);
    else if (line.conversationId) props.onOpenConversation(line.conversationId);
  };
  return (
    <If when={!props.phone && notes.island()}>
      <View
        testID="island"
        style={{
          position: "absolute",
          top: insets().top + islandTop,
          left: 0,
          right: 0,
          alignItems: "center",
          zIndex: layer.island,
          pointerEvents: "box-none",
        }}
      >
        <If when={view()}>
          {(said) => (
            <Popover
              open={open() && Boolean(said())}
              placement="bottom"
              align="center"
              offset={space[4]}
              onOpenChange={(next) => open.set(next)}
              popupStyle={{ width: islandWidth }}
              trigger={
                <View
                  testID="island-capsule"
                  role="button"
                  accessibilityLabel={uiText("islandSummary", {
                    what: phrases().join(" · "),
                  })}
                  accessibilityState={{ expanded: open() }}
                  hoverStyle={{ borderColor: c().strong }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    ...row,
                    gap: space[8],
                    height: control.lg,
                    paddingHorizontal: space[12],
                    borderWidth: border.hair,
                    borderColor: c().border,
                    borderRadius: radius.pill,
                    backgroundColor: c().canvas,
                    boxShadow: shadow().float,
                    cursor: "pointer",
                  }}
                >
                  <StatusDot
                    testID="island-mark"
                    color={mark()}
                    running={said().lead.phase === "running"}
                    failed={said().failed}
                  />
                  <Label variant="small" weight={weight.medium} lines={1}>
                    {lead()}
                  </Label>
                  <If when={rest()}>
                    <Label variant="small" tone="muted" lines={1}>
                      {rest()}
                    </Label>
                  </If>
                </View>
              }
            >
              <IslandCard
                view={said()}
                onRow={openRow}
                onOpenInbox={() => {
                  open.set(false);
                  props.onOpenInbox();
                }}
                onOpenTasks={() => {
                  open.set(false);
                  props.onOpenTasks();
                }}
              />
            </Popover>
          )}
        </If>
      </View>
    </If>
  );
}
