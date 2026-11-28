import type { BoardTaskView, ProjectView } from "@eta/client-contracts";
import { mount, View, windowSize } from "nsh";
import { Tasks } from "../../src/pages/tasks/tasks";
import { createHost, Host } from "../../src/services/host";

// The Tasks page over two projects' tasks, one of neither, and one put away: the Project filter
// keeps one project's tasks, and the archive's count and rows follow it.
const now = Date.now();

const projects: ProjectView[] = [
  {
    id: "p-notes",
    machineId: "m1",
    path: "/home/dev/notes",
    display: "~/notes",
    name: "Notes",
    kind: "project",
    ownerAgentId: null,
    archived: false,
    git: true,
    description: "",
    tasks: { total: 2, done: 1 },
    lastActivityAt: now,
    createdAt: now,
    updatedAt: now,
  },
  {
    id: "p-site",
    machineId: "m1",
    path: "/home/dev/site",
    display: "~/site",
    name: "Site",
    kind: "project",
    ownerAgentId: null,
    archived: false,
    git: false,
    description: "",
    tasks: { total: 1, done: 0 },
    lastActivityAt: now,
    createdAt: now,
    updatedAt: now,
  },
];

const task = (
  number: number,
  title: string,
  projectId: string | null,
  status: "todo" | "done" = "todo",
): BoardTaskView =>
  ({
    id: `t${number}`,
    number,
    title,
    status,
    projectId,
    conversationId: null,
    createdBy: { kind: "user" },
    assigneeAgentId: "ada",
    runStatus: null,
    comments: 0,
    createdAt: now - 60_000,
    updatedAt: now - 60_000,
  }) as unknown as BoardTaskView;

function Fixture() {
  const host = createHost();
  host.state.update((state) => ({
    ...state,
    status: "open",
    targets: {
      ...state.targets,
      projects: { version: 1, revisions: {}, sections: { list: projects } },
      tasks: {
        version: 1,
        revisions: {},
        sections: {
          list: [
            task(1, "Write the notes", "p-notes"),
            task(2, "Tidy the notes", "p-notes", "done"),
            task(3, "Ship the site", "p-site"),
            task(4, "Orphan", null),
          ],
          archived: [
            { ...task(5, "Old notes", "p-notes", "done"), archivedAt: now },
          ],
        },
      },
    },
  }));
  host.call = async <T,>() => undefined as T;
  return (
    <Host.Provider value={host}>
      <View style={{ flex: 1 }}>
        <Tasks
          layout={windowSize().width < 600 ? "phone" : "desktop"}
          onOpen={() => {}}
          onCreate={() => {}}
        />
      </View>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
