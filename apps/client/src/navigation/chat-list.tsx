import type {
  CaptainOperationView,
  ConversationSummary,
} from "@eta/client-contracts";
import type { Point, ViewRef } from "nsh";
import type { Layout } from "../components";
import type { GroupSortMode } from "./group-sort";
import type { GroupSectionName } from "./group-sections";
import { effect, signal, View } from "nsh";
import {
  ActionItem,
  ActionMenu,
  Button,
  Caption,
  colors,
  Compact,
  Field,
  grow,
  Header,
  Icon,
  Label,
  row,
  sizes,
  SmoothScroll,
} from "../components";
import { EmptyState } from "../components/empty-state";
import { canHover } from "../components/menu";
import { control, icon, space } from "../components/tokens";
import { uiText, useText } from "../i18n";
import { useHost } from "../services/host";
import { useLoadState } from "../services/load-status";
import { Disclosure, Tabs } from "../ui";
import { chatListKind, chatListTab, setChatListTab } from "./chat-list-tab";
import { GroupRow } from "./chat-list-rows";
import { groupRowsDrag } from "./group-drag";
import {
  ArchiveGroup,
  archiveGroupAhead,
  GroupMenu,
  RenameGroup,
  ResetGroupContext,
  restoreGroup,
} from "./group-actions";
import { sectionFolded, setSectionFolded } from "./group-fold";
import { arrangeAfterDrop, arrangeGroups, groupSortModes } from "./group-sort";
import {
  groupsOrder,
  groupsSortMode,
  setGroupsOrder,
  setGroupsSortMode,
} from "./group-sort-preference";
import {
  groupAttention,
  openReplies,
  sectionGroups,
  shownWhenFolded,
} from "./group-sections";
import { RailButton } from "./rail-controls";

/** A phone's section heading over the list ("Groups"), and a section's own heading there. */
const sectionHeight = 36;
/** A section's heading in the sidebar and the tablet's list. */
const headingHeight = space[32];
/** Negative right margin to align a centered icon-only button's glyph with `space[16]`. */
const newGroupButtonRightInset = -(control.sm - icon.sm) / 2;

const sectionLabels: Record<GroupSectionName, Parameters<typeof uiText>[0]> = {
  working: "groupSectionWorking",
  archived: "groupSectionArchived",
};

/**
 * The two lists: chats (one member) and group chats (two or more). A tab, not a heading, so the
 * two scenes are not one list.
 */
function ListTabs(props: { height: number }) {
  const text = useText();
  return (
    <Tabs
      options={[
        { value: "chat", label: text("groups") },
        { value: "group", label: text("groupChats") },
      ]}
      value={chatListTab()}
      labelVariant="small"
      boldActive
      onChange={setChatListTab}
      style={{
        flex: 1,
        height: props.height,
        minWidth: 0,
        borderBottomWidth: 0,
        paddingHorizontal: 0,
        gap: space[16],
      }}
    />
  );
}

/**
 * A section's heading: the arrow before its name (pointing down while it is open, right while
 * it is folded), its name, and how many groups stand under it. The whole row folds the section.
 */
function SectionHeading(props: {
  section: GroupSectionName;
  count: number;
  layout: Layout;
}) {
  const c = colors();
  const label = uiText(sectionLabels[props.section]);
  return (
    <Disclosure.Root
      open={() => !sectionFolded(props.section)}
      onOpenChange={(open) => setSectionFolded(props.section, !open)}
    >
      <Disclosure.Trigger
        label={`${label} ${props.count}`}
        style={{
          height: props.layout === "phone" ? sectionHeight : headingHeight,
          paddingHorizontal: space[16],
          flexShrink: 0,
          borderBottomWidth: 1,
          borderColor: c().border,
        }}
      >
        <Caption text={label} style={grow} />
        <Label variant="caption" tone="muted">
          {props.count}
        </Label>
      </Disclosure.Trigger>
    </Disclosure.Root>
  );
}

export interface ChatListProps {
  layout: Layout;
  selected: string;
  onConversation: (id: string) => void;
  onCreate: () => void;
  /** A group was archived from its menu: it left the list. */
  onArchived: (id: string) => void;
  /** The search and command palette, opened from the list's header (DESIGN §12). */
  onPalette: () => void;
}

export function ChatList(
  props: ChatListProps & {
    width?: number;
    collapsed?: boolean;
    /** A tablet's list folds away: the button that does it, in the list's header. */
    onFold?: () => void;
    attachFold?: (node: ViewRef | null) => void;
  },
) {
  const text = useText();
  const c = colors();
  const host = useHost();
  const searching = signal(false);
  const query = signal("");
  const load = useLoadState({ targets: () => ["conversations"] });
  // The group whose menu is open, and where in its row; then the dialog it chose.
  const menu = signal<{ id: string; at: Point } | undefined>(undefined);
  const renaming = signal("");
  const archiving = signal("");
  const resetting = signal("");
  const named = (id: string) =>
    host.conversations().find((group) => group.id === id);
  const phone = () => props.layout === "phone";
  /**
   * Opening a conversation, or its membership changing, shows the tab it belongs on. A later
   * choice of the other tab stays: this only moves when that conversation's kind changes.
   */
  let followed = "";
  effect(() => {
    const id = props.selected;
    if (!id) return;
    const item = host.conversations().find((group) => group.id === id);
    if (!item || item.kind !== "group") return;
    const kind = chatListKind(item);
    const mark = `${id}:${kind}`;
    if (mark === followed) return;
    followed = mark;
    setChatListTab(kind);
  });
  /** The tab this list is: a chat is one member, a group chat is two or more. */
  const inTab = (group: ConversationSummary) =>
    chatListKind(group) === chatListTab();
  const creatingGroup = () => chatListTab() === "group";
  /** The page header's new button (phone and tablet). A chat keeps the name it had. */
  const headerCreateLabel = () =>
    creatingGroup() ? text("newGroupChat") : text("newConversation");
  /** The list's own new button, and the empty state's. */
  const listCreateLabel = () =>
    creatingGroup() ? text("newGroupChat") : text("newGroup");
  /** The live groups on this tab (`kind` is `group`: Captain's own row is elsewhere). */
  const live = () =>
    host
      .conversations()
      .filter(
        (group) => !group.archived && group.kind === "group" && inTab(group),
      );
  /** What the search leaves of them: a few rows by name, not the list's places. */
  const matches = () => {
    const wanted = query().trim().toLowerCase();
    return arrangeGroups(
      live().filter((group) => group.name.toLowerCase().includes(wanted)),
      groupsSortMode(),
      groupsOrder(),
    );
  };
  /** The live groups: who is at work, then everyone else in the sort's order. */
  const placed = () =>
    sectionGroups(
      live(),
      groupsSortMode(),
      groupsOrder(),
      groupAttention(
        host.pending(),
        host.tasks(),
        host.list<CaptainOperationView>("captain", "operations"),
      ),
    );
  const working = () => placed().working;
  /** The live groups that are not at work, under no heading. */
  const rest = () => placed().rest;
  /** The archived groups, the foot of the list, in the order the live ones read. */
  const archived = () =>
    arrangeGroups(
      host
        .conversations()
        .filter(
          (group) => group.archived && group.kind === "group" && inTab(group),
        ),
      groupsSortMode(),
      groupsOrder(),
    );
  const searchingNow = () => !!query().trim();
  /** Every row the list draws in its order: working, then the rest, or the search's few. */
  const listed = () => (searchingNow() ? matches() : [...working(), ...rest()]);
  /**
   * Dragging arranges the list, so only manual mode hears it (a sorted list has no place to take),
   * and only a pointer that can hold a row does: a finger on a row scrolls, or holds it for its
   * menu. Working rows order themselves, so only the untitled list takes a drag, and a search's
   * few rows are not the list's places either.
   */
  const draggable = () =>
    groupsSortMode() === "manual" && canHover && !searchingNow();
  const drag = groupRowsDrag(
    () => (searchingNow() ? [] : rest().map((group) => group.id)),
    (id, to) =>
      setGroupsOrder(
        arrangeAfterDrop(
          groupsOrder(),
          rest().map((group) => group.id),
          id,
          to,
        ),
      ),
  );
  /** Archives a group its menu named: at once unless a reply of a member stands open, which is
   * asked about first (`ArchiveGroup`), as stopping it cannot be taken back quietly. */
  const archive = (group: ConversationSummary) => {
    if (openReplies(group) > 0) {
      archiving.set(group.id);
      return;
    }
    archiveGroupAhead(host, group);
    props.onArchived(group.id);
  };
  const sortLabels: Record<GroupSortMode, Parameters<typeof uiText>[0]> = {
    manual: "groupsSortManual",
    recent: "groupsSortRecent",
    az: "groupsSortAz",
  };
  /** The sort control: a popup off phones, the titled sheet on one (see `ActionMenu`). */
  const sortMenu = () => (
    <ActionMenu
      label={uiText("groupsSortMenu")}
      sheetTitle={uiText("groupsSortMenu")}
      noCaret
      leading={<Icon name="sort" size={icon.sm} tone="muted" />}
      triggerStyle={{
        minWidth: space[24],
        width: space[24],
        height: space[24],
        paddingHorizontal: 0,
      }}
    >
      <Each of={[...groupSortModes]}>
        {(mode) => (
          <ActionItem
            label={uiText(sortLabels[mode()])}
            checked={groupsSortMode() === mode()}
            onSelect={() => setGroupsSortMode(mode())}
          />
        )}
      </Each>
    </ActionMenu>
  );
  const listHeader = {
    ...row,
    justifyContent: "space-between",
    height: space[32],
    paddingHorizontal: space[16],
    borderBottomWidth: 1,
    flexShrink: 0,
  } as const;
  /**
   * One group's row, with its menu where it was asked for; `dragged` says its section takes a
   * drag. A choice closes the menu before it acts (`choose`): the menu's own closing waits on
   * its animation, and the row may be gone before that (archived at once), and come back.
   */
  const rowOf = (group: () => ConversationSummary, dragged: boolean) => {
    const held = drag.gesture(group().id);
    const enabled = () => draggable() && dragged;
    const choose = (then: () => void) => () => {
      menu.set(undefined);
      then();
    };
    return (
      <GroupRow
        group={group()}
        layout={props.layout}
        selected={props.selected === group().id}
        onPress={() => props.onConversation(group().id)}
        onMenu={(at) => menu.set({ id: group().id, at })}
        drag={{
          active: () => drag.active() === group().id,
          enabled,
          register: (view) => drag.register(group().id, view),
          gesture: held,
        }}
      >
        <If when={menu()?.id === group().id ? menu() : undefined}>
          {(open) => (
            <GroupMenu
              group={group()}
              at={open().at}
              onClose={() => menu.set(undefined)}
              onRename={choose(() => renaming.set(group().id))}
              onArchive={choose(() => archive(group()))}
              onResetContext={choose(() => resetting.set(group().id))}
            />
          )}
        </If>
      </GroupRow>
    );
  };
  /** Working under its heading (a folded one keeps only what is unread and the open group,
   * `shownWhenFolded`), then the other live groups under no heading. The archived groups fold
   * at the foot unless opened. */
  const sectionsView = () => (
    <>
      <If when={working().length}>
        <SectionHeading
          section="working"
          count={working().length}
          layout={props.layout}
        />
        <Each
          of={
            sectionFolded("working")
              ? working().filter((group) =>
                  shownWhenFolded(group, props.selected),
                )
              : working()
          }
          key={(group) => group.id}
        >
          {(group) => rowOf(group, false)}
        </Each>
      </If>
      <Each of={rest()} key={(group) => group.id}>
        {(group) => rowOf(group, true)}
      </Each>
      <If when={archived().length}>
        <SectionHeading
          section="archived"
          count={archived().length}
          layout={props.layout}
        />
        <If when={!sectionFolded("archived")}>
          <Each of={archived()} key={(group) => group.id}>
            {(group) => (
              <GroupRow
                group={group()}
                layout={props.layout}
                selected={false}
                onPress={() => {}}
                restore={{
                  label: uiText(
                    chatListKind(group()) === "group"
                      ? "restoreGroupChat"
                      : "restoreGroup",
                  ),
                  onPress: () => restoreGroup(host, group()),
                }}
              />
            )}
          </Each>
        </If>
      </If>
    </>
  );
  return (
    <Compact when={!phone()}>
      <View
        style={{
          ...(phone() || props.layout === "desktop"
            ? grow
            : {
                width: props.width ?? sizes.tabletList,
                height: "100%",
                flexShrink: 0,
              }),
          backgroundColor: phone() ? c().canvas : c().surface,
          borderRightWidth: props.layout === "tablet" ? 1 : 0,
          borderColor: c().border,
        }}
      >
        <If when={props.layout !== "desktop"}>
          <Header
            title={text("chat")}
            layout={props.layout}
            inset={phone() ? space[16] : space[12]}
            end={phone() ? space[4] : undefined}
          >
            <View style={{ flex: 1 }} />
            <If when={phone()}>
              <Button
                label={text("searchConversations")}
                icon="search"
                iconOnly
                tone="ghost"
                size={control.touch}
                iconSize={icon.md}
                style={{ marginRight: -space[8] }}
                onPress={() => searching.set(!searching())}
              />
            </If>
            <Button
              label={headerCreateLabel()}
              icon="plus"
              iconOnly
              tone={phone() ? "ghost" : "plain"}
              size={phone() ? control.touch : undefined}
              iconSize={phone() ? icon.md : undefined}
              onPress={() => props.onCreate()}
            />
            <If when={props.onFold}>
              <RailButton
                label={text("collapseSidebar")}
                icon="sidebar"
                size={control.md}
                iconSize={icon.md}
                expanded
                attach={props.attachFold}
                onPress={() => props.onFold?.()}
              />
            </If>
          </Header>
        </If>
        <If when={searching()}>
          <Field
            label={text("searchConversations")}
            value={query()}
            onChange={query.set}
          />
        </If>
        <View
          style={{
            ...(phone() ? { flexShrink: 0 } : listHeader),
            ...(!phone() ? { borderColor: c().border } : {}),
            ...(props.collapsed
              ? { justifyContent: "center", paddingHorizontal: 0 }
              : {}),
          }}
        >
          <If when={!phone()}>
            <If
              when={props.collapsed}
              else={
                <>
                  <ListTabs height={headingHeight} />
                  <View style={{ ...row, gap: space[4], flexShrink: 0 }}>
                    {sortMenu()}
                    <Button
                      label={uiText("paletteOpen")}
                      icon="search"
                      iconOnly
                      tone="ghost"
                      size={control.sm}
                      iconSize={icon.sm}
                      iconTestID="sidebar-palette-icon"
                      onPress={() => props.onPalette()}
                    />
                    <Button
                      label={listCreateLabel()}
                      icon="plus"
                      iconOnly
                      tone="ghost"
                      size={control.sm}
                      iconSize={icon.sm}
                      iconTestID="sidebar-new-group-icon"
                      onPress={() => props.onCreate()}
                      style={{
                        backgroundColor: "transparent",
                        marginRight: newGroupButtonRightInset,
                      }}
                    />
                  </View>
                </>
              }
            >
              <RailButton
                label={listCreateLabel()}
                icon="plus"
                onPress={props.onCreate}
              />
            </If>
          </If>
        </View>
        <SmoothScroll style={grow} scrollbar={false}>
          <If when={phone()}>
            <View
              style={{
                ...row,
                height: sectionHeight,
                borderBottomWidth: 1,
                borderColor: c().border,
                paddingLeft: space[16],
                paddingRight: space[8],
                justifyContent: "space-between",
              }}
            >
              <ListTabs height={sectionHeight} />
              {/* In a view of its own. As a sheet (on a phone) the menu is two nodes, its trigger
                  and the sheet while it is closed: set beside the caption in this row, they would
                  share the row's space out between them, and the control would stand in its
                  middle. */}
              <View>{sortMenu()}</View>
            </View>
          </If>
          {/* A search's few rows by name; a rail (the folded sidebar) every group in order under
              no heading; else working, the untitled list, and when nothing is live, the empty
              state under them (the archived may still be there). */}
          <If when={searchingNow()}>
            <Each of={matches()} key={(group) => group.id}>
              {(group) => rowOf(group, false)}
            </Each>
            <If when={matches().length === 0}>
              <EmptyState
                size="row"
                status="empty"
                loading={null}
                error={null}
                empty={{
                  title: uiText(
                    creatingGroup() ? "noGroupChatsMatch" : "noGroupsMatch",
                    { query: query() },
                  ),
                  actions: [
                    {
                      label: uiText("clearSearch"),
                      onPress: () => query.set(""),
                    },
                  ],
                }}
                announce
                style={{
                  paddingHorizontal: space[16],
                  paddingVertical: space[12],
                }}
              />
            </If>
          </If>
          <If when={!searchingNow() && props.collapsed}>
            <Each of={listed()} key={(group) => group.id}>
              {(group) => rowOf(group, false)}
            </Each>
          </If>
          <If when={!searchingNow() && !props.collapsed}>
            {sectionsView()}
            <If when={live().length === 0}>
              <EmptyState
                size="row"
                status={load.shown()}
                loading={uiText("loadingConversations")}
                error={{
                  title: uiText("conversationsDidNotLoad"),
                  retry: load.retry,
                  retrying: load.retrying(),
                }}
                empty={{
                  title: creatingGroup()
                    ? text("noGroupChats")
                    : text("noConversations"),
                  actions: [
                    { label: listCreateLabel(), onPress: props.onCreate },
                  ],
                }}
                style={{
                  paddingHorizontal: space[16],
                  paddingVertical: space[12],
                }}
              />
            </If>
          </If>
        </SmoothScroll>
        <If when={named(renaming())}>
          {(group) => (
            <RenameGroup
              group={group()}
              phone={phone()}
              onClose={() => renaming.set("")}
            />
          )}
        </If>
        <If when={named(resetting())}>
          {(group) => (
            <ResetGroupContext
              group={group()}
              phone={phone()}
              onClose={() => resetting.set("")}
            />
          )}
        </If>
        <If when={named(archiving())}>
          {(group) => (
            <ArchiveGroup
              group={group()}
              phone={phone()}
              onClose={() => archiving.set("")}
              onArchived={props.onArchived}
            />
          )}
        </If>
      </View>
    </Compact>
  );
}
