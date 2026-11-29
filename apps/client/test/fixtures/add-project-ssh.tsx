import type {
  MachineView,
  PlaceListing,
  ProjectView,
  SshHostView,
} from "@eta/client-contracts";
import { WireError } from "@eta/client-contracts/wire";
import { mount, signal, Text, View } from "nsh";
import { Button } from "../../src/components";
import { NotificationHost } from "../../src/components/notifications";
import { AddProject } from "../../src/pages/projects/add-project";
import { createHost, Host } from "../../src/services/host";

// Adding a project with an SSH host among the machines: the browse way offers it, and only
// browsing on it; a folder walked to on it is added with the host as its machine. A clone or a
// new project is this machine's. A host whose key is not trusted yet says so under the picker,
// as the host says it.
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

const lab: SshHostView = {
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
  source: "ssh-config",
  home: "/home/lab",
  os: "linux",
  lastTest: { at: now, ok: true, failure: null },
  createdAt: now,
  updatedAt: now,
};

const nas: SshHostView = {
  ...lab,
  id: "s-nas",
  machineId: "m-nas",
  name: "nas",
  host: "nas.local",
  port: 2222,
  configHost: null,
  source: "manual",
  lastTest: null,
};

const listing = (
  path: string,
  display: string,
  names: string[],
): PlaceListing => ({
  path,
  display,
  parent: path === "/home/lab" ? null : { path: "/home/lab", display: "~" },
  crumbs:
    path === "/home/lab"
      ? [{ name: "~", path: "/home/lab" }]
      : [
          { name: "~", path: "/home/lab" },
          { name: path.split("/").at(-1)!, path },
        ],
  entries: names.map((name) => ({
    name,
    path: `${path}/${name}`,
    display: `${display}/${name}`,
    hidden: false,
    git: name === "repo",
    projectId: null,
  })),
  truncated: false,
  drives: [],
});

/** The project a remote path would be, as the host would list it. */
const projectAt = (path: string): ProjectView =>
  ({
    id: `p-${path.split("/").at(-1)}`,
    machineId: "m-lab",
    path,
    display: path.replace("/home/lab", "~"),
    name:
      (path.split("/").at(-1) ?? path)[0]!.toUpperCase() +
      (path.split("/").at(-1) ?? path).slice(1),
    kind: "project",
    ownerAgentId: null,
    archived: false,
    git: path.endsWith("repo"),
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
      "sshHosts.add",
    ],
    targets: {
      ...state.targets,
      machines: { version: 1, revisions: {}, sections: { list: [machine] } },
      projects: { version: 1, revisions: {}, sections: { list: [] } },
      sshHosts: { version: 1, revisions: {}, sections: { list: [lab, nas] } },
      places: {
        version: 1,
        revisions: {},
        sections: { recent: [] },
      },
    },
  }));
  host.call = async <T,>(target: string, action: string, args?: unknown) => {
    log(target, action, args);
    const input = (args ?? {}) as Record<string, string>;
    const remote =
      input.machineId?.startsWith("m-") && input.machineId !== "m1";
    if (target === "places" && action === "capabilities") {
      if (input.machineId === "m-nas")
        // The host's key is not known yet: the host's own two sentences.
        throw new WireError(
          "server",
          "The host's key is not known yet, so the connection was not made. Run ssh to the host once in a terminal to trust its key, then try again.",
          {
            code: "ssh_failed",
            params: {
              kind: "host-key",
              detail:
                "The host's key is not known yet, so the connection was not made. Run ssh to the host once in a terminal to trust its key, then try again.",
            },
          },
        );
      return {
        flavor: "posix",
        home: remote ? "/home/lab" : "/home/dev",
        git: true,
        gh: "missing",
        mkdir: !remote,
        cloneParent: {
          path: remote ? "/home/lab" : "/home/dev/clones",
          display: remote ? "~" : "~/clones",
        },
      } as T;
    }
    if (target === "places" && action === "list")
      return (
        input.path === undefined || input.path === null
          ? listing("/home/lab", "~", ["repo", "notes"])
          : listing(input.path, input.path.replace("/home/lab", "~"), [])
      ) as T;
    if (target === "places" && action === "resolve")
      return {
        path: input.path,
        display: input.path!.replace("/home/dev", "~"),
        exists: true,
        directory: true,
      } as T;
    if (target === "places" && action === "search") return { matches: [] } as T;
    if (target === "places" && action === "clone")
      return { clone: { status: "failed", failure: { code: "network" } } } as T;
    if (target === "projects" && action === "add") {
      const project = projectAt(input.path!);
      return { project, existed: false } as T;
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
