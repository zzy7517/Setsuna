import type {
  AgentMessage,
  BoardTaskDetail,
  TaskRunView,
  ViewMessageRow,
} from "@eta/client-contracts";
import { mount, Text, UrlScheme, View, windowSize } from "nsh";
import { TaskDetail } from "../../src/pages/tasks/task-detail";
import { Host } from "../../src/services/host";
import { placesFakeHost } from "./places-fake";

// A task whose run goes on, on the machine the URL names: "relay" (its host is bringing the
// connection back after a drop) or any other word (the host of `box`, not connected). The SSH
// fake's hosts stand as they do there; every call is logged after the page.
const start = Date.now() - 5 * 60_000;

const said = (session: string, text: string): ViewMessageRow[] => [
  {
    entryId: `${session}-1`,
    seq: 1,
    at: start + 1000,
    message: {
      role: "assistant",
      content: [{ type: "text", text }],
      timestamp: start + 1000,
    } as unknown as AgentMessage,
  },
];

const runOn = (machineId: string, queued = false): TaskRunView => ({
  id: "r-ada",
  agentId: null,
  status: queued ? "queued" : "running",
  queueReason: queued ? "machine_offline" : null,
  machineId,
  sessionId: "s-ada",
  continuesRunId: null,
  workspace: null,
  nudged: false,
  error: null,
  createdAt: start,
  startedAt: start,
  finishedAt: null,
});

const taskOn = (machineId: string, queued = false) =>
  ({
    id: "t1",
    number: 1,
    title: "Fix the footer",
    status: "in_progress",
    createdBy: { kind: "agent", agentId: "ada" },
    assigneeAgentId: "ada",
    conversationId: "group",
    runStatus: queued ? "queued" : "running",
    comments: 0,
    createdAt: start,
    updatedAt: start,
    description: "Fix the footer links.",
    artifacts: [],
    projectId: null,
    workspace: {
      mode: "local",
      base: { kind: "head" },
      path: null,
      branch: null,
    },
    originConversationId: "group",
    runs: [runOn(machineId, queued)],
  }) as unknown as BoardTaskDetail;

function Fixture() {
  const variant = (UrlScheme.url() ?? "") as string;
  const { host, calls } = placesFakeHost(variant);
  const machineId = variant.includes("relay") ? "m-relay" : "m-box";
  const queued = variant.includes("queued");
  host.state.update((state) => ({
    ...state,
    targets: {
      ...state.targets,
      tasks: {
        version: 1,
        revisions: {},
        sections: { list: [taskOn(machineId, queued)], archived: [] },
      },
      "tasks.t1": {
        version: 1,
        revisions: {},
        sections: { task: taskOn(machineId, queued), activity: [] },
      },
      "sessions.s-ada": {
        version: 1,
        revisions: {},
        sections: {
          transcript: { messages: said("s-ada", "Ada reads the footer.") },
          core: { session: "s-ada", running: true },
        },
      },
    },
  }));
  const layout = () =>
    windowSize().width < 600
      ? "phone"
      : windowSize().width < 1200
        ? "tablet"
        : "desktop";
  const noop = () => {};
  return (
    <Host.Provider value={host}>
      <View style={{ flex: 1 }}>
        <TaskDetail id="t1" layout={layout()} onClose={noop} onTask={noop} />
      </View>
      <Text>{calls().join("\n")}</Text>
    </Host.Provider>
  );
}
mount(Fixture);
