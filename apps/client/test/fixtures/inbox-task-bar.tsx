import type { InboxItemView } from "@eta/client-contracts";
import { mount, signal, View } from "nsh";
import { Button, Label, Palette, SafeArea, Screen } from "../../src/components";
import { palette } from "../../src/components";
import { space } from "../../src/components/tokens";
import { InboxTaskBar } from "../../src/pages/tasks/inbox-actions";
import { createHost, Host } from "../../src/services/host";
import { inboxTrail } from "../../src/services/inbox-trail";

// The inbox bar on task `b`, opened from an inbox whose list was [a, b], over a host whose rows
// can be archived. What the bar goes on to is written on screen: `task:<id>`, or `close` when it
// was the last one in the inbox.

const rowOf = (taskId: string, archived = false): InboxItemView => ({
  id: taskId,
  taskId,
  kind: "review",
  unread: false,
  archived,
  snoozeUntil: null,
  held: 0,
  woke: null,
  title: taskId,
  number: 1,
  detail: "",
  status: "in_review",
  actorAgentId: null,
  conversationId: null,
  messageId: null,
  at: 0,
});

function Fixture() {
  const host = createHost();
  const say = signal("none");
  const barShown = signal(true);
  const slow = signal(false);
  let answer: (() => void) | undefined;
  const put = (rows: InboxItemView[]) =>
    host.state.update((state) => ({
      ...state,
      status: "open",
      targets: {
        ...state.targets,
        inbox: { sections: { items: rows }, revisions: {}, version: 0 },
      },
    }));
  put([rowOf("a"), rowOf("b")]);
  inboxTrail.set(["a", "b"]);
  host.call = async <T,>(_target: string, action: string, args?: unknown) => {
    if (action !== "archive") return {} as T;
    const ids = (args as { ids?: string[] } | undefined)?.ids ?? [];
    // A slow host answers when `Answer` is pressed.
    if (slow()) await new Promise<void>((done) => (answer = done));
    put(
      host
        .list<InboxItemView>("inbox", "items")
        .map((row) =>
          ids.includes(row.id) ? { ...row, archived: true } : row,
        ),
    );
    return { ids } as T;
  };
  return (
    <Host.Provider value={host}>
      <Palette.Provider value={() => palette("light")}>
        <Screen.Provider value={() => "desktop"}>
          <SafeArea
            style={{
              backgroundColor: palette("light").canvas,
              padding: space[16],
            }}
          >
            <View style={{ gap: space[8], alignItems: "flex-start" }}>
              <Label>{say()}</Label>
              <Button
                label="Handle a"
                onPress={() =>
                  void host.call("inbox", "archive", { ids: ["a"] })
                }
              />
              <Button label="Slow host" onPress={() => slow.set(true)} />
              <Button label="Answer" onPress={() => answer?.()} />
              <Button
                label="Open another"
                onPress={() => {
                  inboxTrail.set(null);
                  barShown.set(false);
                }}
              />
              <If when={barShown()}>
                <InboxTaskBar
                  taskId="b"
                  onTask={(id) => say.set(`task:${id}`)}
                  onClose={() => say.set("close")}
                />
              </If>
            </View>
          </SafeArea>
        </Screen.Provider>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(Fixture);
