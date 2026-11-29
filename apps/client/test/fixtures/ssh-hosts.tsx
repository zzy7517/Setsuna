import type {
  MachineView,
  ProjectView,
  ProvidersView,
  SshConfigHostResolved,
  SshConfigHostView,
  SshHostView,
} from "@eta/client-contracts";
import { WireError } from "@eta/client-contracts/wire";
import type { Layout } from "../../src/components";
import { mount, signal, Text, UrlScheme, View, windowSize } from "nsh";
import { Settings } from "../../src/pages/settings/settings";
import { createHost, Host } from "../../src/services/host";

// Settings › Machines with SSH hosts: one from ~/.ssh/config whose connection held, one
// added by hand whose last connection failed on the host's key, and (with "others" in the URL)
// two more whose systems are not the two usual ones. The section is the host's (`sshHosts`): a
// connection is tested from a row's menu, a host is edited, or forgotten after a word; "Add
// SSH host" opens a form an alias of the config fills in. A host without the section's op shows
// none of it, as eta's host does.
const now = Date.now();

const studio: MachineView = {
  id: "m-studio",
  kind: "primary",
  name: "studio",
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
  identityFile: "/home/dev/.ssh/id_lab",
  proxyCommand: "",
  jumpHost: "",
  configHost: "lab",
  source: "ssh-config",
  home: "/home/lab",
  os: "linux",
  lastTest: { at: now - 60_000, ok: true, failure: null },
  createdAt: now - 1e6,
  updatedAt: now,
};

const nas: SshHostView = {
  id: "s-nas",
  machineId: "m-nas",
  name: "nas",
  host: "nas.local",
  port: 2222,
  username: "admin",
  identityFile: "",
  proxyCommand: "",
  jumpHost: "",
  configHost: null,
  source: "manual",
  home: null,
  os: null,
  lastTest: {
    at: now - 120_000,
    ok: false,
    failure: {
      kind: "host-key",
      // The host's own two sentences, as `apps/host/src/ssh/failure.ts` writes them.
      text: "The host's key is not in your known_hosts file, or it has changed, so the connection was stopped before signing in.",
      next: "Run ssh to this host once in a terminal, check the key it shows, and try again.",
    },
  },
  createdAt: now - 1e6,
  updatedAt: now,
};

const edge: SshConfigHostView = {
  alias: "edge",
  hostname: "edge.example",
  port: 22,
  username: "root",
  identityFile: "/home/dev/.ssh/id_edge",
  proxyCommand: "",
  jumpHost: "",
  alreadyAdded: false,
};

/** Two hosts whose systems are told as the host told them: one not the usual two, one a Mac. */
const others: SshHostView[] = [
  {
    ...nas,
    id: "s-bsd",
    machineId: "m-bsd",
    name: "bsd",
    host: "bsd.local",
    port: 22,
    username: "",
    home: "/home/ada",
    os: "freebsd",
    lastTest: { at: now, ok: true, failure: null },
  },
  {
    ...nas,
    id: "s-mac",
    machineId: "m-mac",
    name: "mac",
    host: "mac.local",
    port: 22,
    username: "",
    home: "/Users/ada",
    os: "darwin",
    lastTest: { at: now, ok: true, failure: null },
  },
];

const configHosts: SshConfigHostView[] = [
  {
    alias: "lab",
    hostname: "127.0.0.1",
    port: 22,
    username: "lab",
    identityFile: "/home/dev/.ssh/id_lab",
    proxyCommand: "",
    jumpHost: "",
    alreadyAdded: true,
  },
  edge,
];

const emptyProviders: ProvidersView = {
  providers: [],
  revision: "1",
  privateNetwork: { allow: [], loopback: false, invalid: [] },
};

const noop = () => {};

function Fixture() {
  const host = createHost();
  const calls = signal<string[]>([]);
  const log = (target: string, action: string, args: unknown) =>
    calls.update((lines) => [
      ...lines,
      `${target}.${action} ${JSON.stringify(args ?? {})}`,
    ]);
  let hosts = [
    lab,
    nas,
    ...(UrlScheme.url()?.includes("others") ? others : []),
  ];
  const projects: ProjectView[] = [];
  const withSsh = !UrlScheme.url()?.includes("plain");
  const list = <T,>(items: T[]) => ({
    version: 1,
    revisions: {},
    sections: { list: items },
  });
  const publish = () =>
    host.state.update((prev) => ({
      ...prev,
      status: "open",
      ops: withSsh
        ? [
            "sshHosts.add",
            "sshHosts.update",
            "sshHosts.remove",
            "sshHosts.test",
            "sshHosts.configHosts",
            "sshHosts.resolveConfigHost",
            "sshHosts.importConfig",
          ]
        : [],
      targets: {
        ...prev.targets,
        providers: {
          version: 1,
          revisions: {},
          sections: { config: emptyProviders },
        },
        machines: list([studio]),
        projects: list(projects),
        ...(withSsh ? { sshHosts: list(hosts) } : {}),
      },
    }));
  publish();
  host.address.set({ origin: "http://example.invalid" });

  host.call = async <T,>(target: string, action: string, args?: unknown) => {
    log(target, action, args);
    const input = (args ?? {}) as Record<string, string>;
    if (target === "sshHosts" && action === "configHosts")
      return { hosts: configHosts, configPath: "/home/dev/.ssh/config" } as T;
    if (target === "sshHosts" && action === "resolveConfigHost")
      return {
        alias: input.alias,
        hostname: edge.hostname,
        port: edge.port,
        username: edge.username,
        identityFiles: ["/home/dev/.ssh/id_edge", "/home/dev/.ssh/id_old"],
        proxyCommand: "",
        jumpHost: "",
      } satisfies SshConfigHostResolved as T;
    if (target === "sshHosts" && action === "test") {
      // A connection takes a moment, as a real one does: the row says it is being tested.
      await new Promise((done) => setTimeout(done, 60));
      // What a connection that held comes to; the row shows it.
      hosts = hosts.map((one) =>
        one.id === input.hostId
          ? {
              ...one,
              home: "/volume1",
              os: "linux",
              lastTest: { at: now, ok: true, failure: null },
              updatedAt: now,
            }
          : one,
      );
      publish();
      return { host: hosts.find((one) => one.id === input.hostId) } as T;
    }
    if (target === "sshHosts" && action === "remove") {
      const gone = hosts.find((one) => one.id === input.hostId)!;
      hosts = hosts.filter((one) => one.id !== input.hostId);
      publish();
      // How many projects left the list with it: the host's count (two for the lab, one for nas).
      return {
        hostId: gone.id,
        machineId: gone.machineId,
        projects: gone.id === "s-lab" ? 2 : gone.id === "s-nas" ? 1 : 0,
      } as T;
    }
    if (target === "sshHosts" && action === "add") {
      // A key file that is not there on this machine is refused.
      if (input.identityFile === "/nope/id")
        throw new WireError("server", "identity_missing", {
          code: "identity_missing",
          params: { path: input.identityFile },
        });
      // Both a proxy command and a jump host: ssh takes one way in, and the host says so itself.
      if (input.proxyCommand && input.jumpHost)
        throw new WireError(
          "server",
          "a host is reached through a jump host or through a proxy command, not both",
          { code: "host_invalid" },
        );
      const added: SshHostView = {
        ...nas,
        id: "s-edge",
        machineId: "m-edge",
        name: input.name ?? input.host,
        host: input.host,
        port: Number(input.port),
        username: input.username ?? "",
        identityFile: input.identityFile ?? "",
        proxyCommand: input.proxyCommand ?? "",
        jumpHost: input.jumpHost ?? "",
        configHost: null,
        source: "manual",
        lastTest: null,
        createdAt: now,
        updatedAt: now,
      };
      hosts = [...hosts, added];
      publish();
      return { host: added, existed: false } as T;
    }
    return {} as T;
  };

  const width = windowSize().width;
  const layout = (): Layout =>
    width < 600 ? "phone" : width < 1200 ? "tablet" : "desktop";
  return (
    <Host.Provider value={host}>
      <View style={{ flex: 1 }}>
        <Settings
          initial="Machines"
          layout={layout()}
          theme="light"
          chatWidth="standard"
          chatRail
          paletteId="default"
          flavor="mocha"
          onTheme={noop}
          onPalette={noop}
          onFlavor={noop}
          onChatWidth={noop}
          onChatRail={noop}
          onFonts={noop}
          onConnect={noop}
          onTask={noop}
          onClose={noop}
        />
      </View>
      <Text>{calls().join("\n")}</Text>
    </Host.Provider>
  );
}

mount(Fixture);
