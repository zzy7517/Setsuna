import type { Point, ViewRef } from "nsh";
import type { Layout } from "../components";
import type { ChatListProps } from "./chat-list";
import type { Destination, Navigation } from "./routes";
import { sectionsOf } from "./routes";
import { Image, signal, View } from "nsh";
import { useFocusArea } from "../app/focus-areas";
import { paneWidth } from "../app/pane-width";
import {
  ActionItem,
  colors,
  focusRing,
  Icon,
  Label,
  PaneHandle,
  row,
  sizes,
} from "../components";
import { pickerTarget } from "../components/element-picker";
import { MenuFrame } from "../components/menu";
import {
  border,
  control,
  icon,
  radius,
  shadow,
  space,
  weight,
} from "../components/tokens";
import { uiText, useText } from "../i18n";
import { PRODUCT } from "../product";
import { RollingNumber } from "../components/rolling-number";
import { useFeatures } from "../services/features";
import { useHost } from "../services/host";
import type { InboxItemView } from "@eta/client-contracts";
import { showToast, undoMs } from "../components/toast";
import { inboxOpenUnread } from "../services/inbox-trail";
import { chatUnreadTotal, formatUnread, unreadCap } from "../services/unread";
import { CaptainCard, RailCaptain } from "./captain";
import { InboxSection } from "./inbox-section";
import { ChatList } from "./chat-list";
import { RailButton } from "./rail-controls";

/** A destination: a row in the wide sidebar, a cell in the tablet rail, a tab on a phone (the
 * tab bar's height inside its top border). */
const itemHeight = {
  wide: 28,
  /** A section edge to edge in the sidebar, as tall as its header. */
  flush: space[40],
  rail: 48,
  phone: sizes.phoneNav - border.hair,
} as const;
/** Five tabs across a phone. */
const phoneItemWidth = "20%";
/** An unread count over a rail or tab icon. */
const badgeHeight = 16;
const footerHeight = 36;
/** Negative right margin to align a centered icon-only button's glyph with `space[16]`. */
const collapseButtonRightInset = -(control.md - icon.md) / 2;
/** The mark beside the name: as tall as the name's capitals, which is what a wordmark's mark is. */
const markSize = space[12];

/**
 * Yuki's mark as the wordmark draws it: the ring with an opening and the point in the opening
 * of `assets/Yuki-Logo.svg` (the program's icon), without its plate and in one colour, as the
 * icons are drawn (an image from a path). The box is the mark's own: 1190 around the ring's
 * centre, where the round ends of the ring reach. A moment is a point on a circle that does not
 * close.
 */
function Mark(props: { size: number; color: string; testID?: string }) {
  const src = () =>
    `data:image/svg+xml,${encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="405 405 1190 1190"><circle cx="1000" cy="1000" r="520" fill="none" stroke="${props.color}" stroke-width="150" stroke-linecap="round" stroke-dasharray="2380 887"/><circle cx="1341" cy="608" r="125" fill="${props.color}"/></svg>`,
    )}`;
  return (
    <Image
      testID={props.testID}
      src={src()}
      fadeDuration={0}
      accessibilityElementsHidden
      style={{ width: props.size, height: props.size, flexShrink: 0 }}
    />
  );
}

export function NavItem(props: {
  item: Destination;
  selected: boolean;
  layout: Layout;
  count?: number;
  onContextMenu?: (event: { position: Point }) => void;
  /** Edge to edge with a divider on that side: the sidebar's sections
   * (under them, like the rows below) and Settings (over it, at the foot). */
  flush?: "top" | "bottom";
  /** One step down: the section rows under the wordmark, not Settings. */
  compact?: boolean;
  onPress: () => void;
}) {
  const c = colors();
  const text = useText();
  const picker = pickerTarget(
    "NavItem",
    "apps/client/src/navigation/sidebar.tsx",
  );
  const wide = () => props.layout === "desktop";
  const phone = () => props.layout === "phone";
  /** How many are unread behind this destination, past the cap the way the badge writes it
   * (`99+`); the count's digits roll to a new one in place (`RollingNumber`). */
  const counting = () => props.count ?? 0;
  const countVariant = () => (wide() ? "small" : "caption");
  const countTone = () => (wide() ? "ink" : "buttonInk");
  return (
    <View
      {...picker}
      role="button"
      accessibilityLabel={text(props.item[1])}
      accessibilityState={{ selected: props.selected }}
      onPress={() => props.onPress()}
      onContextMenu={props.onContextMenu}
      hoverStyle={{ backgroundColor: c().selected }}
      focusVisibleStyle={focusRing(c())}
      style={{
        ...(wide() ? row : { alignItems: "center", justifyContent: "center" }),
        height: wide()
          ? props.compact
            ? space[32]
            : props.flush
              ? itemHeight.flush
              : itemHeight.wide
          : phone()
            ? itemHeight.phone
            : itemHeight.rail,
        width: phone() ? phoneItemWidth : "100%",
        flexShrink: 0,
        paddingHorizontal: wide()
          ? props.flush
            ? space[16]
            : props.compact
              ? space[12]
              : space[8]
          : 0,
        ...(props.flush === "bottom"
          ? { borderBottomWidth: 1, borderColor: c().border }
          : props.flush === "top"
            ? { borderTopWidth: 1, borderColor: c().border }
            : {}),
        gap: wide() ? (props.compact ? space[4] : space[8]) : space[4],
        backgroundColor:
          props.selected && !phone() ? c().selected : "transparent",
        cursor: "pointer",
      }}
    >
      <Icon
        name={props.item[2]}
        size={
          wide()
            ? props.compact
              ? icon.sm
              : icon.md
            : phone()
              ? icon.lg
              : icon.md
        }
        tone={props.selected || wide() ? "ink" : "muted"}
        testID={wide() ? `sidebar-nav-icon-${props.item[0]}` : undefined}
      />
      <Label
        variant={wide() ? (props.compact ? "small" : "body") : "caption"}
        tone={wide() || props.selected ? "ink" : "muted"}
        weight={phone() && props.selected ? weight.strong : weight.regular}
        style={wide() ? { flex: 1 } : undefined}
      >
        {text(props.item[1])}
      </Label>
      <If when={counting() > 0}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
            ...(wide()
              ? {}
              : {
                  position: "absolute",
                  height: badgeHeight,
                  minWidth: badgeHeight,
                  paddingHorizontal: space[2],
                  top: phone() ? 8 : 4,
                  left: phone() ? "56%" : "62%",
                  borderRadius: radius.pill,
                  backgroundColor: phone() ? c().blue : c().button,
                }),
          }}
        >
          <If
            when={counting() > unreadCap}
            else={
              <RollingNumber
                value={counting()}
                variant={countVariant()}
                tone={countTone()}
              />
            }
          >
            {/* Past the cap the badge is written, not counted (`99+`): the digits roll up to it,
                and the cap itself is one word. */}
            <Label variant={countVariant()} tone={countTone()}>
              {formatUnread(counting())}
            </Label>
          </If>
        </View>
      </If>
    </View>
  );
}

export function DesktopSidebar(
  props: Navigation &
    Omit<ChatListProps, "layout"> & {
      collapsed: boolean;
      onToggle: () => void;
      /** The task open on the task page, so its inbox row stays highlighted. */
      taskId: string;
      /** Opens that task on the existing task page. */
      onOpenInboxTask: (id: string) => void;
    },
) {
  const text = useText();
  const c = colors();
  const host = useHost();
  // Captain, the tasks, the routines and the plugins are drawn where the host has them.
  const features = useFeatures();
  const check = () =>
    host.tasks().filter((task) => task.status === "in_review").length;
  const chats = () => chatUnreadTotal(host.conversations());
  const inbox = () =>
    inboxOpenUnread(host.list<InboxItemView>("inbox", "items"));
  const navCount = (page: string) =>
    page === "tasks"
      ? check()
      : page === "chat"
        ? chats()
        : page === "pending"
          ? inbox()
          : 0;
  const inboxMenu = signal<Point | undefined>(undefined);
  let focusToggle = false;
  let sidebarNode: ViewRef | undefined;
  const holdsFocus = signal(false);
  // F6 stops here too (DESIGN §12): the region takes the keys without a tab
  // stop of its own.
  useFocusArea({
    id: "sidebar",
    focus: () => sidebarNode?.focus(),
    focused: () => holdsFocus(),
  });
  function toggleSidebar() {
    focusToggle = true;
    props.onToggle();
  }
  function attachToggle(node: ViewRef | null) {
    if (!node || !focusToggle) return;
    focusToggle = false;
    node.focus();
  }
  return (
    <View
      testID="desktop-sidebar"
      role="region"
      focusable
      accessibilityLabel={uiText("sidebarLabel")}
      ref={(node) => {
        sidebarNode = node;
      }}
      onFocusIn={() => holdsFocus.set(true)}
      onFocusOut={() => holdsFocus.set(false)}
      style={{
        width: props.collapsed ? sizes.rail : paneWidth("sidebar"),
        height: "100%",
        flexShrink: 0,
        borderRightWidth: 1,
        borderColor: c().border,
        backgroundColor: c().surface,
      }}
    >
      <View
        style={{
          ...row,
          justifyContent: props.collapsed ? "center" : "space-between",
          height: space[40],
          paddingHorizontal: props.collapsed ? space[4] : space[16],
          borderBottomWidth: 1,
          borderColor: c().border,
          flexShrink: 0,
        }}
      >
        <If when={props.collapsed}>
          <RailButton
            label={text("expandSidebar")}
            icon="sidebar"
            size={control.md}
            iconSize={icon.md}
            expanded={false}
            attach={attachToggle}
            onPress={toggleSidebar}
          />
        </If>
        <If when={!props.collapsed}>
          <View
            style={{
              ...row,
              width: "100%",
              justifyContent: "space-between",
            }}
          >
            {/* Yuki's own wordmark (DESIGN §17): its mark and the name as it is written, not a
                small-caps shout. */}
            <View
              accessibilityLabel={PRODUCT}
              style={{ ...row, alignItems: "center", gap: space[8] }}
            >
              <Mark size={markSize} color={c().ink} testID="sidebar-mark" />
              <Label variant="subtitle" weight={weight.strong} tone="ink">
                {PRODUCT}
              </Label>
            </View>
            <RailButton
              label={text("collapseSidebar")}
              icon="sidebar"
              size={control.md}
              iconSize={icon.md}
              iconTestID="sidebar-collapse-icon"
              expanded
              style={{ marginRight: collapseButtonRightInset }}
              attach={attachToggle}
              onPress={toggleSidebar}
            />
          </View>
        </If>
      </View>
      <If when={features.captain()}>
        <If
          when={props.collapsed}
          else={
            <CaptainCard
              selected={props.page === "captain"}
              onPress={() => props.onNavigate("captain")}
            />
          }
        >
          <RailCaptain
            selected={props.page === "captain"}
            onPress={() => props.onNavigate("captain")}
          />
        </If>
      </If>
      <View
        web={{ element: "nav" }}
        style={{
          flexShrink: 0,
          ...(props.collapsed
            ? {
                alignItems: "center",
                paddingVertical: space[8],
                borderBottomWidth: 1,
                borderColor: c().border,
              }
            : {}),
        }}
      >
        <Each of={sectionsOf(features)}>
          {(item) => (
            <If
              when={props.collapsed}
              else={
                <If
                  when={item()[0] === "pending"}
                  else={
                    <NavItem
                      item={item()}
                      layout="desktop"
                      flush="bottom"
                      compact
                      selected={props.page === item()[0]}
                      count={navCount(item()[0])}
                      onPress={() => props.onNavigate(item()[0])}
                    />
                  }
                >
                  <InboxSection
                    selected={props.page === "pending"}
                    taskId={props.taskId}
                    onNavigate={() => props.onNavigate("pending")}
                    onOpenTask={props.onOpenInboxTask}
                    onConversation={props.onConversation}
                    onContextMenu={(event) => inboxMenu.set(event.position)}
                  />
                </If>
              }
            >
              <RailButton
                label={text(item()[1])}
                icon={item()[2]}
                selected={props.page === item()[0]}
                count={navCount(item()[0])}
                onPress={() => props.onNavigate(item()[0])}
                onContextMenu={
                  item()[0] === "pending"
                    ? (event) => inboxMenu.set(event.position)
                    : undefined
                }
              />
            </If>
          )}
        </Each>
      </View>
      <ChatList
        layout="desktop"
        collapsed={props.collapsed}
        selected={props.selected}
        onConversation={props.onConversation}
        onCreate={props.onCreate}
        onArchived={props.onArchived}
        onPalette={props.onPalette}
      />
      <If
        when={props.collapsed}
        else={
          <NavItem
            item={["settings", "settings", "settings"]}
            layout="desktop"
            flush="top"
            selected={props.page === "settings"}
            onPress={() => props.onNavigate("settings")}
          />
        }
      >
        <View
          style={{
            height: footerHeight,
            justifyContent: "center",
            alignItems: "center",
            flexShrink: 0,
            borderTopWidth: 1,
            borderColor: c().border,
          }}
        >
          <RailButton
            label={text("settings")}
            icon="settings"
            selected={props.page === "settings"}
            onPress={() => props.onNavigate("settings")}
          />
        </View>
      </If>
      <If when={!props.collapsed}>
        <PaneHandle pane="sidebar" />
      </If>
      <If when={inboxMenu()}>
        {(at) => (
          <InboxReadMenu
            at={at()}
            onClose={() => inboxMenu.set(undefined)}
            onRead={async () => {
              const result = await host.action(() =>
                host.call<{ ids: string[] }>("inbox", "markAllRead", {}),
              );
              const ids = result?.ids ?? [];
              if (ids.length === 0) return;
              showToast({
                title: uiText("inboxReadToast"),
                duration: undoMs,
                action: {
                  label: uiText("undo"),
                  onPress: () => {
                    void host.call("inbox", "markRead", { ids, unread: true });
                  },
                },
              });
            }}
          />
        )}
      </If>
    </View>
  );
}

/** The sidebar row's menu: mark every open inbox row read. */
const inboxMenuWidth = 220;

export function InboxReadMenu(props: {
  at: Point;
  onClose: () => void;
  onRead: () => void;
}) {
  const c = colors();
  return (
    <View
      style={{
        position: "absolute",
        left: props.at.x,
        top: props.at.y,
        width: 1,
        height: 1,
      }}
    >
      <MenuFrame
        open
        offset={0}
        onOpenChange={(open) => {
          if (!open) props.onClose();
        }}
        popupStyle={{
          width: inboxMenuWidth,
          paddingVertical: space[4],
          borderWidth: 1,
          borderColor: c().strong,
          backgroundColor: c().canvas,
          boxShadow: shadow().popover,
        }}
        trigger={<View style={{ width: 1, height: 1 }} />}
      >
        <ActionItem
          label={uiText("inboxMarkAllRead")}
          onSelect={() => {
            props.onClose();
            props.onRead();
          }}
        />
      </MenuFrame>
    </View>
  );
}
