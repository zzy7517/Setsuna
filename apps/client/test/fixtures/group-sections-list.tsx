import type {
  AgentView,
  BoardTaskView,
  ConversationSummary,
  InteractionView,
  ProjectView,
} from "@eta/client-contracts";
import { mount, signal, Storage, View } from "nsh";
import { Screen } from "../../src/components";
import { NotificationHost } from "../../src/components/notifications";
import { ChatList } from "../../src/navigation/chat-list";
import { createHost, Host } from "../../src/services/host";
import { answerArchives, list } from "./group-sort-groups";

// The sidebar's groups with something said of each: one waits for an answer (a question in the
// inbox), one for a check (a task in review), two have a member at work, three are quiet, and
// one is archived. Waiting and a check no longer take a heading of their own. Storage `layout`
// is `phone` for the phone's list, else the desktop sidebar's. Storage `selected` is the group
// that is open (none by default), `unread` the groups with unread rows (comma-separated ids).

const now = 1_700_000_000_000;
const minutes = (count: number) => now - count * 60_000;

const agents: AgentView[] = [
  {
    id: "ada",
    name: "Ada",
    instructions: "",
    persona: "",
    model: null,
    runtime: "eta",
    thinkingLevel: null,
    machineId: null,
    plugins: [],
    skippedPlugins: [],
    systemRole: null,
    avatarSeed: null,
    avatarSeeds: [],
  } as unknown as AgentView,
];
agents.push({ ...agents[0]!, id: "bo", name: "Bo" });

const projects: ProjectView[] = [
  {
    id: "p-site",
    machineId: "m1",
    path: "/workspace/site",
    display: "~/workspace/site",
    name: "site",
    kind: "project",
    ownerAgentId: null,
    archived: false,
    createdAt: 0,
    updatedAt: 0,
  },
];

function group(
  id: string,
  name: string,
  extra: Partial<ConversationSummary> = {},
): ConversationSummary {
  return {
    id,
    projectId: "p-site",
    kind: "group",
    name,
    archived: false,
    stewardId: null,
    participants: [
      { agentId: "ada", sessionId: null, lastSeq: 0, status: "idle" },
    ],
    lastSeq: 1,
    readSeq: 1,
    unread: 0,
    preview: "",
    lastMessageAt: minutes(10),
    createdAt: minutes(10),
    updatedAt: minutes(10),
    ...extra,
  };
}

const conversations: ConversationSummary[] = [
  group("asking", "Asking", {
    lastMessageAt: minutes(1),
    updatedAt: minutes(1),
  }),
  group("checking", "Checking", {
    lastMessageAt: minutes(2),
    updatedAt: minutes(2),
  }),
  group("sketch", "Sketch", {
    participants: [
      { agentId: "ada", sessionId: "s-ada", lastSeq: 1, status: "queued" },
    ],
    lastMessageAt: minutes(0),
    updatedAt: minutes(0),
  }),
  group("busy", "Busy", {
    participants: [
      { agentId: "bo", sessionId: "s-bo", lastSeq: 1, status: "working" },
    ],
    lastMessageAt: minutes(3),
    updatedAt: minutes(3),
  }),
  group("launch", "Launch", {
    lastMessageAt: minutes(4),
    updatedAt: minutes(4),
  }),
  group("pricing", "Pricing page", {
    lastMessageAt: minutes(5),
    updatedAt: minutes(5),
  }),
  group("docs", "Docs", { lastMessageAt: minutes(6), updatedAt: minutes(6) }),
  group("standup", "Standup", {
    participants: [
      { agentId: "ada", sessionId: null, lastSeq: 0, status: "idle" },
      { agentId: "bo", sessionId: null, lastSeq: 0, status: "idle" },
    ],
    lastMessageAt: minutes(8),
    updatedAt: minutes(8),
  }),
  group("gone", "Gone", {
    archived: true,
    lastMessageAt: minutes(7),
    updatedAt: minutes(7),
  }),
];

const inbox: InteractionView[] = [
  {
    id: "q1",
    sessionId: "s-ada",
    questionId: "q1",
    agentId: "ada",
    conversationId: "asking",
    replyId: null,
    prompt: "Which color?",
    options: ["Blue", "Green"],
    multi: false,
    status: "pending",
    answer: null,
    revision: 1,
    createdAt: minutes(1),
    updatedAt: minutes(1),
  },
];

const tasks: BoardTaskView[] = [
  {
    id: "t1",
    number: 7,
    title: "Check the header",
    status: "in_review",
    createdBy: { kind: "agent", agentId: "ada" },
    assigneeAgentId: "ada",
    conversationId: "checking",
    runStatus: "completed",
    comments: 0,
    createdAt: minutes(2),
    updatedAt: minutes(2),
  },
];

void Promise.all([
  Storage.getItem("layout"),
  Storage.getItem("selected"),
  Storage.getItem("unread"),
]).then(([layout, selected, unread]) => {
  const withUnread = (items: ConversationSummary[]) =>
    unread
      ? items.map((item) =>
          unread.split(",").includes(item.id) ? { ...item, unread: 2 } : item,
        )
      : items;
  function Fixture() {
    const host = createHost();
    host.state.update((state) => ({
      ...state,
      status: "open",
      ops: ["conversations.update"],
      targets: {
        ...state.targets,
        agents: list(agents),
        projects: list(projects),
        conversations: list(withUnread(conversations)),
        inbox: list(inbox),
        tasks: list(tasks),
      },
    }));
    answerArchives(host);
    const chosen = signal(selected ?? "");
    const noop = () => {};
    const phone = layout === "phone";
    return (
      <Screen.Provider value={() => (phone ? "phone" : "desktop")}>
        <Host.Provider value={host}>
          <View style={{ flex: 1 }}>
            <ChatList
              layout={phone ? "phone" : "desktop"}
              selected={chosen()}
              onConversation={chosen.set}
              onCreate={noop}
              onArchived={noop}
              onPalette={noop}
            />
          </View>
          {/* The toasts an archive or a restore says itself with. */}
          <NotificationHost />
        </Host.Provider>
      </Screen.Provider>
    );
  }
  mount(() => <Fixture />);
});
