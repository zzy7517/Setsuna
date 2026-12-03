import { mount, signal, View } from "nsh";
import { NotificationHost } from "../../src/components/notifications";
import { ChatList } from "../../src/navigation/chat-list";
import { createHost, Host } from "../../src/services/host";
import { answerArchives, list, threeGroups } from "./group-sort-groups";

// The desktop sidebar's three groups, on a host that answers an archive from a group's menu, and
// the toasts that say so.

function Fixture() {
  const host = createHost();
  host.state.update((state) => ({
    ...state,
    status: "open",
    ops: ["conversations.update"],
    targets: {
      ...state.targets,
      agents: list([]),
      projects: list([]),
      conversations: list(threeGroups()),
    },
  }));
  answerArchives(host);
  const selected = signal("launch");
  const noop = () => {};
  return (
    <Host.Provider value={host}>
      <View style={{ flex: 1, width: 320 }}>
        <ChatList
          layout="desktop"
          selected={selected()}
          onConversation={selected.set}
          onCreate={noop}
          onArchived={noop}
          onPalette={noop}
        />
      </View>
      <NotificationHost />
    </Host.Provider>
  );
}

mount(() => <Fixture />);
