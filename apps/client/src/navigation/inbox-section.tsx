import type { BoardTaskStatus, InboxItemView } from "@eta/client-contracts";
import type { Point } from "nsh";
import { signal, View } from "nsh";
import { colors, focusRing, Icon, Label, row } from "../components";
import { AgentFace } from "../components/agent-face";
import { StatusDot } from "../components/status-dot";
import { icon, space, weight } from "../components/tokens";
import { uiText, useText } from "../i18n";
import { TaskGlyph } from "../pages/tasks/status";
import { draftFocus, openFromInbox } from "../services/inbox-trail";
import { inboxSecondLine } from "../services/inbox/detail";
import { selectRows } from "../services/inbox/order";
import { relativeTime, useHost } from "../services/host";
import { useLoadState } from "../services/load-status";
import { formatUnread } from "../services/unread";

/** How many rows the section shows before "show more". The display setting will replace this. */
const previewCount = 5;
/** A two-line row in the sidebar. */
const rowHeight = space[48];

/**
 * The inbox section in the expanded desktop sidebar. A row opens the existing
 * task page; the list stays here.
 */
export function InboxSection(props: {
  selected: boolean;
  taskId: string;
  onNavigate: () => void;
  onOpenTask: (id: string) => void;
  onConversation: (id: string) => void;
  onContextMenu?: (event: { position: Point }) => void;
}) {
  const host = useHost();
  const c = colors();
  const text = useText();
  const folded = signal(false);
  const expanded = signal(false);
  const load = useLoadState({ targets: () => ["inbox"] });
  const openRows = () =>
    selectRows({
      items: host.list<InboxItemView>("inbox", "items"),
      view: "open",
      now: Date.now(),
    });
  const unread = () => openRows().filter((item) => item.unread).length;
  const visible = () => {
    const all = openRows();
    if (expanded() || all.length <= previewCount) return all;
    const head = all.slice(0, previewCount);
    const current = all.find((item) => item.taskId === props.taskId);
    if (current && !head.some((item) => item.id === current.id))
      return [...head.slice(0, previewCount - 1), current];
    return head;
  };
  const hidden = () => openRows().length - visible().length;
  const actorName = (id: string | null) =>
    id === null
      ? ""
      : (host.people().find((agent) => agent.id === id)?.name ?? "");

  function openRow(item: InboxItemView) {
    if (item.unread && !item.archived)
      void host.call("inbox", "markRead", { ids: [item.id], unread: false });
    if (item.kind === "draft" && item.conversationId) {
      draftFocus.set(item.messageId);
      props.onConversation(item.conversationId);
      return;
    }
    if (item.taskId) {
      openFromInbox(
        openRows()
          .map((row) => row.taskId)
          .filter((id): id is string => id !== null),
        item.taskId,
        props.onOpenTask,
      );
    }
  }

  return (
    <View
      style={{ flexShrink: 0, borderBottomWidth: 1, borderColor: c().border }}
    >
      <View
        style={{
          ...row,
          height: space[32],
          paddingLeft: space[12],
          paddingRight: space[8],
          gap: space[4],
          backgroundColor: props.selected ? c().selected : "transparent",
        }}
      >
        <View
          role="button"
          accessibilityLabel={text("pending")}
          accessibilityState={{ selected: props.selected }}
          onPress={props.onNavigate}
          onContextMenu={props.onContextMenu}
          hoverStyle={{ backgroundColor: c().selected }}
          focusVisibleStyle={focusRing(c())}
          style={{
            ...row,
            flex: 1,
            height: space[32],
            gap: space[4],
            cursor: "pointer",
          }}
        >
          <Icon
            name="bell"
            size={icon.sm}
            tone="ink"
            testID="sidebar-nav-icon-pending"
          />
          <Label variant="small" tone="ink" style={{ flex: 1 }}>
            {text("pending")}
          </Label>
          <If when={unread() > 0}>
            <Label variant="small" tone="blue">
              {formatUnread(unread())}
            </Label>
          </If>
        </View>
        <View
          role="button"
          accessibilityLabel={uiText(folded() ? "inboxExpand" : "inboxFold")}
          onPress={() => folded.set(!folded())}
          style={{
            width: icon.lg,
            height: icon.lg,
            alignItems: "center",
            justifyContent: "center",
            cursor: "pointer",
          }}
        >
          <Icon
            name={folded() ? "right" : "down"}
            size={icon.sm}
            tone="muted"
          />
        </View>
      </View>
      <If when={!folded()}>
        <If
          when={load.status() !== "ready"}
          else={
            <If
              when={visible().length > 0}
              else={
                <Label
                  variant="caption"
                  tone="muted"
                  style={{
                    paddingHorizontal: space[12],
                    paddingVertical: space[8],
                  }}
                >
                  {uiText("inboxSectionEmpty")}
                </Label>
              }
            >
              <Each of={visible()} key={(item) => item.id}>
                {(item) => {
                  const line = () =>
                    inboxSecondLine(item(), actorName(item().actorAgentId));
                  const current = () =>
                    props.taskId !== "" && item().taskId === props.taskId;
                  return (
                    <View
                      role="button"
                      accessibilityLabel={
                        item().number == null
                          ? item().title
                          : `#${item().number} ${item().title}`
                      }
                      accessibilityState={{ selected: current() }}
                      onPress={() => openRow(item())}
                      hoverStyle={{ backgroundColor: c().selected }}
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        ...row,
                        minHeight: rowHeight,
                        paddingLeft: space[12],
                        paddingRight: space[8],
                        gap: space[8],
                        backgroundColor: current()
                          ? c().selected
                          : "transparent",
                        cursor: "pointer",
                      }}
                    >
                      <View
                        style={{
                          width: icon.md,
                          alignItems: "center",
                          flexShrink: 0,
                        }}
                      >
                        <If when={item().status}>
                          <TaskGlyph
                            status={item().status as BoardTaskStatus}
                            size={icon.sm}
                          />
                        </If>
                        <If when={!item().status && item().actorAgentId}>
                          <AgentFace
                            id={item().actorAgentId ?? undefined}
                            size={icon.md}
                          />
                        </If>
                      </View>
                      <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                        <Label
                          variant="small"
                          lines={1}
                          weight={
                            item().unread ? weight.strong : weight.regular
                          }
                        >
                          {item().number == null
                            ? item().title
                            : `#${item().number} ${item().title}`}
                        </Label>
                        <Label
                          variant="caption"
                          lines={1}
                          tone={line().woke ? "blue" : "muted"}
                        >
                          {line().text}
                        </Label>
                      </View>
                      <If when={item().unread}>
                        <StatusDot color={c().blue} />
                      </If>
                      <Label variant="caption" tone="muted" lines={1}>
                        {relativeTime(item().at)}
                      </Label>
                    </View>
                  );
                }}
              </Each>
              <If when={!expanded() && hidden() > 0}>
                <View
                  role="button"
                  onPress={() => expanded.set(true)}
                  style={{
                    height: space[32],
                    justifyContent: "center",
                    paddingHorizontal: space[12],
                    cursor: "pointer",
                  }}
                >
                  <Label variant="caption" tone="muted">
                    {uiText("inboxShowMore", { count: hidden() })}
                  </Label>
                </View>
              </If>
              <If when={expanded() && openRows().length > previewCount}>
                <View
                  role="button"
                  onPress={() => expanded.set(false)}
                  style={{
                    height: space[32],
                    justifyContent: "center",
                    paddingHorizontal: space[12],
                    cursor: "pointer",
                  }}
                >
                  <Label variant="caption" tone="muted">
                    {uiText("inboxShowLess")}
                  </Label>
                </View>
              </If>
            </If>
          }
        >
          <If
            when={load.status() === "error"}
            else={
              <Label
                variant="caption"
                tone="muted"
                style={{
                  paddingHorizontal: space[12],
                  paddingVertical: space[8],
                }}
              >
                {uiText("loadingPending")}
              </Label>
            }
          >
            <View
              role="button"
              onPress={load.retry}
              style={{
                paddingHorizontal: space[12],
                paddingVertical: space[8],
              }}
            >
              <Label variant="caption" tone="muted">
                {uiText("inboxCouldNotLoad")}
              </Label>
            </View>
          </If>
        </If>
      </If>
    </View>
  );
}
