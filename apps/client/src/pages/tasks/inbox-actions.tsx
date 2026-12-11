import type { InboxItemView } from "@eta/client-contracts";
import { cleanup, keymap, signal, View } from "nsh";
import { Button, colors, Label, row } from "../../components";
import { showToast, undoMs } from "../../components/toast";
import { control, space } from "../../components/tokens";
import { uiText } from "../../i18n";
import { clock, useHost } from "../../services/host";
import {
  inboxTrail,
  nextInboxTask,
  snoozeUntil,
} from "../../services/inbox-trail";
import { topDismissable } from "../../ui/behaviors/dismissable";

const SNOOZE = [
  ["1h", "inboxSnooze1h"],
  ["3h", "inboxSnooze3h"],
  ["1d", "inboxSnooze1d"],
  ["3d", "inboxSnooze3d"],
  ["1w", "inboxSnooze1w"],
] as const;

/** Whether the task was opened from one of the inbox's rows: its bar shows, and closing it goes
 * back to the inbox where the inbox's list is the page's. */
export const openedFromInbox = (taskId: string) =>
  (inboxTrail() ?? []).includes(taskId);

/**
 * The inbox row on a task opened from the inbox: snooze (H), accept and archive, archive (E).
 * A task opened from anywhere else only says when a snooze brings it back, and can bring it
 * back now. Opening it that way does not mark the row read and does not end the snooze.
 *
 * Once the row has left (archived, snoozed, accepted), the next one still in the inbox is
 * opened in its place (`onTask`), and when it was the last the task closes as its back closes it
 * (`onClose`).
 */
export function InboxTaskBar(props: {
  taskId: string;
  onTask: (id: string) => void;
  onClose: () => void;
}) {
  const host = useHost();
  const c = colors();
  const choosing = signal(false);
  // The bar went with its task (another was opened while the host answered): what it asked for
  // still lands, but there is nothing here to go on from.
  let shown = true;
  cleanup(() => {
    shown = false;
  });
  const rowOf = () =>
    host
      .list<InboxItemView>("inbox", "items")
      .find((item) => item.taskId === props.taskId);
  const fromInbox = () => openedFromInbox(props.taskId);
  const snoozed = () => {
    const item = rowOf();
    return (
      item !== undefined &&
      !item.archived &&
      item.snoozeUntil !== null &&
      item.snoozeUntil > Date.now()
    );
  };
  const free = () => fromInbox() && topDismissable() === "absent";
  cleanup(
    keymap.bind(
      {
        h: () => {
          if (free()) choosing.set(!choosing());
        },
        e: () => {
          if (free()) void archive();
        },
      },
      { when: "notEditing" },
    ),
  );

  function advance() {
    if (!shown) return;
    const next = nextInboxTask(
      inboxTrail() ?? [],
      host.list<InboxItemView>("inbox", "items"),
      props.taskId,
    );
    if (next.type === "next") props.onTask(next.taskId);
    else if (next.type === "last") props.onClose();
  }
  function undo(title: string, run: () => void) {
    showToast({
      title,
      duration: undoMs,
      action: { label: uiText("undo"), onPress: run },
    });
  }
  async function archive() {
    const item = rowOf();
    if (!item || item.archived) return;
    const result = await host.action(() =>
      host.call<{ ids: string[] }>("inbox", "archive", { ids: [item.id] }),
    );
    const ids = result?.ids ?? [];
    if (ids.length === 0) return;
    undo(uiText("inboxArchivedToast"), () => {
      void host.call("inbox", "unarchive", { ids });
    });
    advance();
  }
  async function accept() {
    const item = rowOf();
    const previous = host
      .tasks()
      .find((task) => task.id === props.taskId)?.status;
    await host.action(() =>
      host.call("tasks", "update", {
        taskId: props.taskId,
        status: "done",
      }),
    );
    if (item && !item.archived)
      await host.action(() =>
        host.call("inbox", "archive", { ids: [item.id] }),
      );
    if (previous)
      undo(uiText("inboxArchivedToast"), () => {
        void host.call("tasks", "update", {
          taskId: props.taskId,
          status: previous,
        });
        if (item) void host.call("inbox", "unarchive", { ids: [item.id] });
      });
    advance();
  }
  async function snooze(until: number) {
    const item = rowOf();
    if (!item) return;
    const result = await host.action(() =>
      host.call<{ ids: string[] }>("inbox", "snooze", {
        ids: [item.id],
        until,
      }),
    );
    const ids = result?.ids ?? [];
    if (ids.length === 0) return;
    choosing.set(false);
    undo(uiText("inboxSnoozeToast"), () => {
      void host.call("inbox", "wake", { ids });
    });
    advance();
  }
  async function wake() {
    const item = rowOf();
    if (!item) return;
    await host.action(() => host.call("inbox", "wake", { ids: [item.id] }));
  }
  const until = () => rowOf()?.snoozeUntil;
  if (!fromInbox() && !snoozed()) return null;
  return (
    <View
      style={{
        gap: space[4],
        paddingHorizontal: space[12],
        paddingVertical: space[4],
        borderBottomWidth: 1,
        borderColor: c().border,
      }}
    >
      <If when={snoozed() && until()}>
        <View style={{ ...row, minHeight: control.touch, gap: space[8] }}>
          <Label variant="caption" tone="muted" style={{ flex: 1 }}>
            {uiText("inboxComesBack", { time: clock(until()!) })}
          </Label>
          <Button
            label={uiText("inboxWakeNow")}
            tone="ghost"
            size={control.touch}
            onPress={() => void wake()}
          />
        </View>
      </If>
      <If when={fromInbox() && !snoozed()}>
        <View
          style={{
            ...row,
            minHeight: control.touch,
            gap: space[8],
            flexWrap: "wrap",
          }}
        >
          <Button
            label={uiText("inboxSnooze")}
            shortcut="H"
            tone="ghost"
            size={control.touch}
            expanded={choosing()}
            onPress={() => choosing.set(!choosing())}
          />
          <Button
            label={uiText("inboxAcceptArchive")}
            tone="primary"
            size={control.touch}
            onPress={() => void accept()}
          />
          <Button
            label={uiText("inboxArchive")}
            shortcut="E"
            tone="ghost"
            size={control.touch}
            onPress={() => void archive()}
          />
        </View>
      </If>
      <If when={choosing()}>
        <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
          <Each of={SNOOZE}>
            {(choice) => (
              <Button
                label={uiText(choice()[1])}
                tone="plain"
                size={control.touch}
                onPress={() => void snooze(snoozeUntil(choice()[0]))}
              />
            )}
          </Each>
        </View>
      </If>
    </View>
  );
}
