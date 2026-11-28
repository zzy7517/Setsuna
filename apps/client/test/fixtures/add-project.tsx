import type {
  CloneView,
  MachineView,
  ProjectView,
  RecentPlace,
} from "@eta/client-contracts";
import { WireError } from "@eta/client-contracts/wire";
import { mount, signal, Text, View } from "nsh";
import { Button } from "../../src/components";
import { NotificationHost } from "../../src/components/notifications";
import { AddProject } from "../../src/pages/projects/add-project";
import { createHost, Host } from "../../src/services/host";

// The ways of adding a project over the places picker, with a host that answers at once: a folder
// found is added as it is (`projects.add`), a clone is cloned where the machine keeps them and
// then added, and a new project is made by the host under a parent (`projects.createFresh`). One
// folder is a project already, which is said, not refused; a name with a slash in it is refused,
// and a clone of a repository git cannot reach fails under the picker's rows.
const now = Date.now();

const machine: MachineView = {
  id: "m1",
  name: "studio",
  kind: "primary",
  status: "online",
  fingerprint: null,
  home: "/home/dev",
  os: "linux",
  maxActiveRuns: 2,
  createdAt: now,
  lastSeenAt: now,
  version: null,
  platform: "linux-x64",
  install: null,
  protocol: null,
  updateError: null,
  tailnetNode: null,
  build: null,
};

const recent: RecentPlace[] = [
  {
    machineId: "m1",
    path: "/home/dev/notes",
    display: "~/notes",
    projectId: "p-notes",
    parent: { path: "/home/dev", display: "~" },
    usedAt: now,
  },
];

/** The project a path would be, as the host would list it. */
const projectAt = (path: string): ProjectView =>
  ({
    id: `p-${path.split("/").at(-1)}`,
    machineId: "m1",
    path,
    display: path.replace("/home/dev", "~"),
    name:
      (path.split("/").at(-1) ?? path)[0]!.toUpperCase() +
      (path.split("/").at(-1) ?? path).slice(1),
    kind: "project",
    ownerAgentId: null,
    archived: false,
    git: true,
    description: "",
    tasks: { total: 0, done: 0 },
    lastActivityAt: now,
    createdAt: now,
    updatedAt: now,
  }) as ProjectView;

function Fixture() {
  const host = createHost();
  const calls = signal<string[]>([]);
  const added = signal("");
  const open = signal(false);
  const log = (target: string, action: string, args: unknown) =>
    calls.update((lines) => [
      ...lines,
      `${target}.${action} ${JSON.stringify(args ?? {})}`,
    ]);
  host.state.update((state) => ({
    ...state,
    status: "open",
    ops: [
      "projects.add",
      "projects.createFresh",
      "places.capabilities",
      "places.resolve",
      "places.list",
      "places.search",
      "places.mkdir",
      "places.clone",
      "places.cancelClone",
      "places.remember",
    ],
    targets: {
      ...state.targets,
      machines: { version: 1, revisions: {}, sections: { list: [machine] } },
      projects: {
        version: 1,
        revisions: {},
        sections: { list: [projectAt("/home/dev/notes")] },
      },
      places: { version: 1, revisions: {}, sections: { recent } },
    },
  }));
  host.call = async <T,>(target: string, action: string, args?: unknown) => {
    log(target, action, args);
    const input = (args ?? {}) as Record<string, string>;
    if (target === "places" && action === "capabilities")
      return {
        flavor: "posix",
        home: "/home/dev",
        git: true,
        gh: "missing",
        mkdir: true,
        cloneParent: { path: "/home/dev/clones", display: "~/clones" },
      } as T;
    if (target === "places" && action === "resolve")
      return {
        path: input.path,
        display: input.path!.replace("/home/dev", "~"),
        exists: true,
        directory: true,
      } as T;
    if (target === "places" && action === "search") return { matches: [] } as T;
    if (target === "places" && action === "list")
      return { path: "/", entries: [], parent: null, crumbs: [] } as T;
    if (target === "places" && action === "clone") {
      // A repository git cannot reach: said by the picker, under its rows.
      if (input.url!.includes("/unreachable"))
        throw new WireError("server", "git failed", {
          code: "network",
          params: { detail: "git exited with 128" },
        });
      const name = input
        .url!.split("/")
        .at(-1)!
        .replace(/\.git$/, "");
      const target = `${input.parent}/${name}`;
      return {
        clone: {
          id: "c1",
          machineId: input.machineId!,
          repo: input.url,
          target: { path: target, display: target.replace("/home/dev", "~") },
          status: "done",
          progress: null,
          failure: null,
          startedAt: now,
          endedAt: now,
        } satisfies CloneView,
      } as T;
    }
    if (target === "projects" && action === "add") {
      const project = projectAt(input.path!);
      return {
        project,
        existed: project.id === "p-notes",
      } as T;
    }
    if (target === "projects" && action === "createFresh") {
      if (input.name!.includes("/"))
        throw new WireError("server", "name_invalid", {
          code: "name_invalid",
          params: { name: input.name },
        });
      return {
        project: projectAt(`${input.parent}/${input.name}`),
        existed: false,
      } as T;
    }
    return {} as T;
  };
  return (
    <Host.Provider value={host}>
      <View style={{ flex: 1 }}>
        <Button label="Add project" onPress={() => open.set(true)} />
        <Text>{`Added: ${added()}`}</Text>
        <Text>{calls().join("\n")}</Text>
        <If when={open()}>
          <AddProject
            layout="desktop"
            onClose={() => open.set(false)}
            onAdded={(id) => {
              added.set(id);
              open.set(false);
            }}
          />
        </If>
      </View>
      <NotificationHost />
    </Host.Provider>
  );
}

mount(() => <Fixture />);
