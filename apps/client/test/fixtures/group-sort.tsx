import type { ConversationSummary } from "@eta/client-contracts";
import { mount, signal, View } from "nsh";
import { ChatList } from "../../src/navigation/chat-list";
import { createHost, Host } from "../../src/services/host";

// The desktop sidebar's groups, three of them, each with its own last word: Launch said the newest
// thing, then Pricing page, then Docs. Their names sort the other way round (Docs, Launch,
// Pricing page), so an order the screen shows says which one it read.

const now = 1_700_000_000_000;
const group = (id: string, name: string, at: number): ConversationSummary => ({
  id,
  projectId: "p-site",
  kind: "group",
  name,
  archived: false,
  stewardId: null,
  participants: [],
  lastSeq: 0,
  readSeq: 0,
  unread: 0,
  preview: "",
  lastMessageAt: at,
  createdAt: now,
  updatedAt: at,
});

function Fixture() {
  const host = createHost();
  const list = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 0,
  });
  host.state.update((state) => ({
    ...state,
    status: "open",
    ops: ["conversations.update"],
    targets: {
      ...state.targets,
      agents: list([]),
      projects: list([]),
      conversations: list([
        group("pricing", "Pricing page", now - 60_000),
        group("docs", "Docs", now - 120_000),
        group("launch", "Launch", now),
      ]),
    },
  }));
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
        />
      </View>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
