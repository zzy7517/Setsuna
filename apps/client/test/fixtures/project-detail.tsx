import type { BoardTaskView, ProjectView } from "@eta/client-contracts";
import { WireError } from "@eta/client-contracts/wire";
import { mount, signal, Text, View, windowSize } from "nsh";
import { NotificationHost } from "../../src/components/notifications";
import { Projects } from "../../src/pages/projects/projects";
import { NewTask } from "../../src/pages/tasks/new-task";
import { createHost, Host } from "../../src/services/host";

// A project's page over two projects and the board's tasks: what the user wrote about it for the
// agents (saved by `projects.update`, refused when it has a secret in it), how its tasks stand,
// the board with this project's tasks alone, and a task made there, for the project. A rename, a
// removal and a restoration change the list the page goes back to.
const now = Date.now();

const project = (
  id: string,
  name: string,
  path: string,
  extra: Partial<ProjectView> = {},
): ProjectView =>
  ({
    id,
    machineId: "m1",
    path,
    display: path.replace("/home/dev", "~"),
    name,
    kind: "project",
    ownerAgentId: null,
    archived: false,
    git: false,
    description: "",
    tasks: { total: 0, done: 0 },
    lastActivityAt: now,
    createdAt: now - 100_000,
    updatedAt: now - 100_000,
    ...extra,
  }) as ProjectView;

const projects: ProjectView[] = [
  project("p-notes", "Notes", "/home/dev/notes", {
    git: true,
    description: "Keep it short.",
    tasks: { total: 2, done: 1 },
    lastActivityAt: now - 60_000,
  }),
  project("p-site", "Site", "/home/dev/site", {
    tasks: { total: 1, done: 0 },
    lastActivityAt: now - 3_600_000,
  }),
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

const tasks: BoardTaskView[] = [
  task(1, "Write the notes", "p-notes"),
  task(2, "Tidy the notes", "p-notes", "done"),
  task(3, "Ship the site", "p-site"),
  task(4, "Orphan", null),
];

function Fixture() {
  const host = createHost();
  const calls = signal<string[]>([]);
  const newTask = signal(false);
  const newTaskProject = signal("");
  const opened = signal("");
  const log = (target: string, action: string, args: unknown) =>
    calls.update((lines) => [
      ...lines,
      `${target}.${action} ${JSON.stringify(args ?? {})}`,
    ]);
  /** What the host lists now: a change is kept for the next one, as a host would. */
  let current = projects;
  const list = (entries: ProjectView[]) => {
    current = entries;
    host.state.update((state) => ({
      ...state,
      targets: {
        ...state.targets,
        projects: { version: 1, revisions: {}, sections: { list: entries } },
      },
    }));
  };
  host.state.update((state) => ({
    ...state,
    status: "open",
    ops: ["projects.add", "projects.update", "tasks.create"],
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
      projects: { version: 1, revisions: {}, sections: { list: projects } },
      tasks: {
        version: 1,
        revisions: {},
        sections: { list: tasks, archived: [] },
      },
      conversations: { version: 1, revisions: {}, sections: { list: [] } },
    },
  }));
  host.call = async <T,>(target: string, action: string, args?: unknown) => {
    log(target, action, args);
    const input = (args ?? {}) as Record<string, unknown>;
    if (target === "projects" && action === "update") {
      const id = input.projectId as string;
      if (
        typeof input.description === "string" &&
        input.description.includes("secret")
      )
        throw new WireError("server", "description_too_long", {
          code: "description_too_long",
          params: { max: 10_000 },
        });
      list(
        current.map((entry) =>
          entry.id === id
            ? ({
                ...entry,
                ...(input.name === undefined
                  ? {}
                  : { name: input.name as string }),
                ...(input.description === undefined
                  ? {}
                  : { description: input.description as string }),
                ...(input.archived === undefined
                  ? {}
                  : { archived: input.archived as boolean }),
              } as ProjectView)
            : entry,
        ),
      );
      return {} as T;
    }
    if (target === "tasks" && action === "create") {
      const made = (input.tasks as { title: string }[])[0]!;
      return {
        tasks: [
          task(9, made.title, (input.projectId as string | null) ?? null),
        ],
      } as T;
    }
    return {} as T;
  };
  const layout = () =>
    windowSize().width < 600
      ? "phone"
      : windowSize().width < 1200
        ? "tablet"
        : "desktop";
  return (
    <Host.Provider value={host}>
      <View style={{ flex: 1 }}>
        <Text>{`Opened task: ${opened()}`}</Text>
        <Text>{calls().join("\n")}</Text>
        <View style={{ flex: 1 }}>
          <Projects
            layout={layout()}
            taskId=""
            onOpenTask={opened.set}
            onRelatedTask={() => {}}
            onCloseTask={() => {}}
            onCreateTask={(projectId) => {
              newTaskProject.set(projectId);
              newTask.set(true);
            }}
          />
        </View>
        <If when={newTask()}>
          <NewTask
            phone={layout() === "phone"}
            projectId={newTaskProject() || undefined}
            onOpen={opened.set}
            onClose={() => newTask.set(false)}
          />
        </If>
      </View>
      <NotificationHost />
    </Host.Provider>
  );
}

mount(() => <Fixture />);
