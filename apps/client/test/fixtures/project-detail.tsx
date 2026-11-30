import type {
  BoardTaskDetail,
  BoardTaskView,
  ConversationSummary,
  MemberView,
  ProjectView,
} from "@eta/client-contracts";
import { WireError } from "@eta/client-contracts/wire";
import { mount, signal, Storage, Text, View, windowSize } from "nsh";
import { NotificationHost } from "../../src/components/notifications";
import { Projects } from "../../src/pages/projects/projects";
import { NewTask } from "../../src/pages/tasks/new-task";
import { createHost, Host } from "../../src/services/host";

// A project's page over two projects and the board's tasks: what the user wrote about it for the
// agents (saved by `projects.update`, refused when it has a secret in it), how its tasks stand,
// the board with this project's tasks alone, and a task made there, for the project. A rename, a
// removal and a restoration change the list the page goes back to. The task opened in a page is
// kept as the workspace keeps it, so the tests see it close when the page is left.
//
// Storage `board: "none"` is a host that has no task board; `restore: "fails"` one whose
// restoration of a project is refused; `runs: "yes"` one that keeps connections to SSH hosts
// (the third phase's), with a project on `lab`, where tasks and groups run too.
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
  status: "todo" | "done" | "cancelled" = "todo",
  projectIds?: string[],
): BoardTaskView =>
  ({
    id: `t${number}`,
    number,
    title,
    status,
    projectId,
    ...(projectIds === undefined ? {} : { projectIds }),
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
  // Cancelled: off the board as the host counts it, so off its page's tiles too.
  task(5, "Drop the hero", "p-site", "cancelled"),
  // A task of two projects: on the board of each, its own project first.
  task(6, "Both of them", "p-notes", "todo", ["p-notes", "p-site"]),
];

/** What the host says of a task opened: its note is what its page shows and its card does not. */
const detail = (number: number, note: string): BoardTaskDetail =>
  ({
    id: `t${number}`,
    number,
    title: tasks[number - 1]!.title,
    status: "todo",
    projectId: tasks[number - 1]!.projectId,
    createdBy: { kind: "user" },
    assigneeAgentId: "ada",
    conversationId: null,
    runStatus: null,
    comments: 0,
    createdAt: now - 60_000,
    updatedAt: now - 60_000,
    description: note,
    artifacts: [],
    workspace: {
      mode: "local",
      base: { kind: "head" },
      path: null,
      branch: null,
    },
    originConversationId: null,
    dependents: [],
    runs: [],
  }) as unknown as BoardTaskDetail;

/** The board, and what the host says of the tasks the tests open. */
const board = {
  tasks: {
    version: 1,
    revisions: {},
    sections: { list: tasks, archived: [] },
  },
  "tasks.t1": {
    version: 1,
    revisions: {},
    sections: {
      task: detail(1, "Every evening, a line a page."),
      activity: [],
    },
  },
  "tasks.t3": {
    version: 1,
    revisions: {},
    sections: { task: detail(3, "The hero, then the pricing."), activity: [] },
  },
};

/** The groups of the first project (and one of another), for a host that makes groups (`talks`). */
const talks = (): ConversationSummary[] => {
  const member = (agentId: string): MemberView => ({
    agentId,
    sessionId: null,
    lastSeq: 0,
    status: "idle",
  });
  const base = {
    kind: "group" as const,
    archived: false,
    stewardId: "ada",
    lastSeq: 0,
    readSeq: 0,
    unread: 0,
    lastMessageAt: now,
    createdAt: now,
    updatedAt: now,
  };
  return [
    {
      ...base,
      id: "c-planners",
      projectId: "p-notes",
      name: "Planners",
      participants: [member("ada"), member("lin")],
      preview: "Ship it Friday",
    },
    {
      ...base,
      id: "c-quiet",
      projectId: "p-notes",
      name: "Quiet",
      participants: [member("lin")],
      preview: "",
    },
    {
      ...base,
      id: "c-elsewhere",
      projectId: "p-other",
      name: "Elsewhere",
      participants: [member("ada")],
      preview: "Not this project's",
    },
    // A group of two projects: in each project's Groups tab, where it stands one of two.
    {
      ...base,
      id: "c-both",
      projectId: "p-notes",
      projectIds: ["p-notes", "p-site"],
      name: "Both",
      participants: [member("ada")],
      preview: "In both projects",
    },
  ];
};

/** A project on the SSH host `lab`, for a host that runs things there (`runs`). */
const labProject = project("p-lab", "Lab site", "/home/lab/site", {
  machineId: "m-lab",
  display: "~/site",
});

function Fixture(props: {
  board: "yes" | "none";
  restore: "ok" | "fails";
  talks: "yes" | "none";
  runs: "yes" | "none";
  /** Whether lab's connection stands ("down": the link to it is not up). */
  lab: "up" | "down";
}) {
  const host = createHost();
  const calls = signal<string[]>([]);
  const newTask = signal(false);
  /** A group opened from the page's Groups tab, and the project a group is made in from it. */
  const openConversation = signal("");
  const newGroupIn = signal("");
  const newTaskProject = signal("");
  /** The task open in a project's page, and the related ones under it, as the workspace keeps them. */
  const opened = signal("");
  const openedBefore: string[] = [];
  const openTask = (id: string) => {
    openedBefore.length = 0;
    opened.set(id);
  };
  const openRelatedTask = (id: string) => {
    if (id === opened()) return;
    if (opened()) openedBefore.push(opened());
    opened.set(id);
  };
  const closeTask = () => opened.set(openedBefore.pop() ?? "");
  const log = (target: string, action: string, args: unknown) =>
    calls.update((lines) => [
      ...lines,
      `${target}.${action} ${JSON.stringify(args ?? {})}`,
    ]);
  /** What the host lists now: a change is kept for the next one, as a host would. */
  let current = props.runs === "yes" ? [...projects, labProject] : projects;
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
    ops: [
      "projects.add",
      "projects.update",
      "tasks.create",
      ...(props.talks === "none"
        ? []
        : ["conversations.create", "sshHosts.connect"]),
      ...(props.runs === "yes" ? ["sshHosts.add", "sshHosts.connect"] : []),
    ],
    targets: {
      ...state.targets,
      ...(props.board === "none" ? {} : board),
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
      projects: { version: 1, revisions: {}, sections: { list: current } },
      // The SSH host the lab project is on, connected, for a host that keeps connections.
      ...(props.runs === "yes"
        ? {
            sshHosts: {
              version: 1,
              revisions: {},
              sections: {
                list: [
                  {
                    id: "s-lab",
                    machineId: "m-lab",
                    name: "lab",
                    host: "lab",
                    port: 22,
                    username: "lab",
                    identityFile: "",
                    proxyCommand: "",
                    jumpHost: "",
                    configHost: "lab",
                    source: "manual",
                    home: "/home/lab",
                    os: "linux",
                    lastTest: null,
                    createdAt: now,
                    updatedAt: now,
                    connection:
                      props.lab === "down"
                        ? null
                        : {
                            status: "connected",
                            stage: null,
                            failure: null,
                            remote: null,
                            attempts: 0,
                            at: now,
                          },
                  },
                ],
              },
            },
          }
        : {}),
      conversations: {
        version: 1,
        revisions: {},
        sections: { list: props.talks === "none" ? [] : talks() },
      },
    },
  }));
  // A host that has said hello, and (with `board: "none"`) says nothing of tasks.
  host.everConnected.set(true);
  if (props.board === "none")
    host.state.update((state) => ({
      ...state,
      ops: state.ops.filter((op) => !op.startsWith("tasks.")),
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
      if (input.archived === false && props.restore === "fails")
        throw new Error("the disk is full");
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
        <Text>{`Opened group: ${openConversation()} · New group in: ${newGroupIn()}`}</Text>
        <View style={{ flex: 1 }}>
          <Projects
            layout={layout()}
            taskId={opened()}
            onOpenTask={openTask}
            onRelatedTask={openRelatedTask}
            onCloseTask={closeTask}
            onLeaveTasks={() => openTask("")}
            onCreateTask={(projectId) => {
              newTaskProject.set(projectId);
              newTask.set(true);
            }}
            onOpenConversation={(id) => openConversation.set(id)}
            onNewGroup={(projectId) => newGroupIn.set(projectId)}
          />
        </View>
        <If when={newTask()}>
          <NewTask
            phone={layout() === "phone"}
            projectId={newTaskProject() || undefined}
            onOpen={() => {}}
            onClose={() => newTask.set(false)}
          />
        </If>
      </View>
      <NotificationHost />
    </Host.Provider>
  );
}

void Storage.getItem("board").then((board) =>
  Storage.getItem("restore").then((restore) =>
    Storage.getItem("talks").then((talks) =>
      Storage.getItem("runs").then((runs) =>
        Storage.getItem("lab").then((lab) =>
          mount(() => (
            <Fixture
              board={board === "none" ? "none" : "yes"}
              restore={restore === "fails" ? "fails" : "ok"}
              talks={talks === "yes" ? "yes" : "none"}
              runs={runs === "yes" ? "yes" : "none"}
              lab={lab === "down" ? "down" : "up"}
            />
          )),
        ),
      ),
    ),
  ),
);
