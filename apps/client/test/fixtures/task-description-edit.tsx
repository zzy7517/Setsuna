import type {
  AttachmentView,
  BoardTaskDetail,
  TaskActivityView,
} from "@eta/client-contracts";
import type { Layout } from "../../src/components";
import { mount, signal, Storage, Text, View, windowSize } from "nsh";
import { TaskDetail } from "../../src/pages/tasks/task-detail";
import { createHost, Host } from "../../src/services/host";

// A task's page whose description takes pasted files (`tasks.attach`). Saves are listed under
// "Sent:".

const start = Date.UTC(2026, 2, 3, 12);
const uploaded = new Map<string, AttachmentView>();

function layoutOf(width: number): Layout {
  return width >= 1200 ? "desktop" : width >= 700 ? "tablet" : "phone";
}

function taskOf(attachments: AttachmentView[] = []): BoardTaskDetail {
  return {
    id: "t2",
    number: 2,
    title: "Build the login API",
    description: "Say what is on the screenshot.",
    ...(attachments.length ? { descriptionAttachments: attachments } : {}),
    status: "in_review",
    projectId: null,
    workspace: {
      mode: "worktree",
      base: null,
      path: null,
      branch: null,
    },
    originConversationId: null,
    artifacts: [],
    runs: [],
    createdBy: { kind: "user", agentId: null },
    assigneeAgentId: "ada",
    conversationId: null,
    comments: 0,
    createdAt: start,
    updatedAt: start,
    archivedAt: null,
    archivedBy: null,
    runStatus: null,
    runStartedAt: null,
    queueReason: null,
  };
}

function Fixture() {
  const host = createHost();
  const sent = signal<string[]>([]);
  const task = signal(taskOf());
  host.state.update((state) => ({
    ...state,
    status: "open",
    ops: ["tasks.attach", "tasks.update"],
    targets: {
      ...state.targets,
      agents: {
        version: 1,
        revisions: {},
        sections: {
          list: [
            { id: "ada", name: "Ada" },
            { id: "lin", name: "Lin" },
          ],
        },
      },
      tasks: {
        version: 1,
        revisions: {},
        sections: { list: [task()] },
      },
      "tasks.t2": {
        version: 1,
        revisions: {},
        sections: { task: task(), activity: [] as TaskActivityView[] },
      },
    },
  }));
  host.call = (async (_target: string, action: string, args: unknown) => {
    if (action === "attach") {
      const chunk = args as {
        uploadId: string;
        name: string;
        contentType?: string;
        data: string;
        last?: boolean;
      };
      const file = {
        id: chunk.uploadId,
        name: chunk.name,
        contentType: chunk.contentType ?? "application/octet-stream",
        size: Buffer.from(chunk.data, "base64").byteLength,
      };
      uploaded.set(file.id, file);
      return { attachment: chunk.last ? file : null };
    }
    if (action === "update") {
      const { description, attachments } = args as {
        description?: string;
        attachments?: string[];
      };
      const files = (attachments ?? []).flatMap((id) => {
        const file = uploaded.get(id);
        return file ? [file] : [];
      });
      const next = taskOf(files);
      if (description !== undefined) next.description = description;
      task.set(next);
      host.state.update((state) => ({
        ...state,
        targets: {
          ...state.targets,
          tasks: {
            version: 1,
            revisions: {},
            sections: { list: [next] },
          },
          "tasks.t2": {
            version: 1,
            revisions: {},
            sections: { task: next, activity: [] },
          },
        },
      }));
      sent.set([
        ...sent(),
        `tasks.update ${description ?? ""}${
          files.length
            ? ` files=${files.map((file) => file.name).join("+")}`
            : ""
        }`,
      ]);
      return { task: next };
    }
    return undefined;
  }) as typeof host.call;
  const layout = () => layoutOf(windowSize().width);
  return (
    <Host.Provider value={host}>
      <View style={{ flex: 1 }}>
        <Text>{`Sent: ${sent().join(" | ")}`}</Text>
        <TaskDetail
          id="t2"
          layout={layout()}
          onClose={() => {}}
          onTask={() => {}}
        />
      </View>
    </Host.Provider>
  );
}

void Storage.clear().then(() => mount(() => <Fixture />));
