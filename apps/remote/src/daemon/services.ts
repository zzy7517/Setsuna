/*
 * What the daemon does on its machine besides owning sessions: the places of a machine as
 * `@eta/places` answers them (list, resolve, make a directory, clone, search), by the same rules
 * as on the host's own machine since it is the same code; the repositories of a folder and of a
 * directory by the markers (`@setsuna/reposcan`, as the host reads them); git for whatever the
 * host's own rules ask of it (a clone's target, a new repository's first commit); a task's
 * worktree; and what oar finds installed, for a page to pick a runtime from.
 *
 * Every process starts with the daemon's environment: the minimal one the host started it with,
 * and what the login shell set that is worth taking (`login-env.ts`). The SSH session the daemon
 * was started from is not in it (the host starts it with a clean environment), so no CLI
 * inherits that session's variables.
 */
import type {
  MachinePlaceOp,
  MachinePlaceReply,
  NestedScan,
} from "@eta/client-contracts";
import { Places } from "@eta/places";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { isAbsolute } from "node:path";
import {
  createRuntimeRegistry,
  defaultRuntimes,
  type AvailableInstallation,
  type InstallationSnapshot,
  type ListModelsResult,
  type Runtime,
} from "@botiverse/oar";
import { markerRoot, markedRepository, scanNested } from "@setsuna/reposcan";
import type { LoginShellCapture } from "../login-env";
import {
  nodeProjectFilesFs,
  type ProjectFilesOp,
  walkProjectFiles,
} from "../project-files";
import { runProgram } from "../run";
import type { Paths } from "../self";
import {
  listWorktrees,
  prepareWorktree,
  removeWorktree,
  WorktreeFailure,
} from "../worktree";
import { badRequest, Refused } from "./errors";
import { ErrorCode } from "../protocol";

/** What the host's environment says that is not for git: another repository, or a language. */
const NOT_FOR_GIT =
  /^(?:GIT_DIR|GIT_WORK_TREE|GIT_INDEX_FILE|GIT_COMMON_DIR|GIT_OBJECT_DIRECTORY|GIT_ALTERNATE_OBJECT_DIRECTORIES|GIT_NAMESPACE|GIT_PREFIX|LANGUAGE|LANG|LC_.*)$/;

/** The runtimes that are not in this build: oar's `installation()` says pi is available because it ships with oar, but its SDK is not bundled (a single file with it is 20 MB), and a session on it would only fail. */
const NOT_BUILT: ReadonlySet<string> = new Set(["pi"]);

/** How long a git the host asks of has, and the most it may say. */
const GIT_MS = 20_000;
const GIT_MS_MAX = 10 * 60_000;
const GIT_STDOUT = 1024 * 1024;
const GIT_STDERR = 64 * 1024;

export interface GitRun {
  readonly args: readonly string[];
  readonly cwd: string;
  readonly limitMs?: number | undefined;
}

export interface GitAnswer {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
  readonly tooMuch: boolean;
  /** There is no git on this machine. */
  readonly missing: boolean;
  readonly ms: number;
}

export interface Services {
  readonly paths: Paths;
  readonly registry: ReturnType<typeof createRuntimeRegistry>;
  readonly login: LoginShellCapture;
  /** The environment everything here starts with. */
  env(): NodeJS.ProcessEnv;
  places(
    callId: string,
    op: MachinePlaceOp | ProjectFilesOp,
    hooks: { emit?: (event: unknown) => void },
  ): Promise<MachinePlaceReply>;
  cancelPlace(callId: string): boolean;
  reposScan(path: unknown): Promise<NestedScan>;
  reposRoot(
    path: unknown,
  ): Promise<{ root: string | null; repository: boolean }>;
  git(git: GitRun): Promise<GitAnswer>;
  worktree(method: string, params: Record<string, unknown>): Promise<unknown>;
  inventory(runtimeId: string): Promise<unknown>;
  models(runtimeId: string, installation: unknown): Promise<ListModelsResult>;
  authStatus(runtimeId: string, installation: unknown): Promise<unknown>;
  /** What the daemon has under way for `daemon.status`. */
  placesRunning(): string[];
}

export interface ServiceOptions {
  readonly paths: Paths;
  readonly login: LoginShellCapture;
  /** A module of runtimes to add to oar's own (a test's scripted CLI); given the oar namespace, returning runtimes. */
  readonly withRuntimes?: string | undefined;
  readonly oar: typeof import("@botiverse/oar");
  readonly kernel: typeof import("@botiverse/oar/kernel");
}

/** The directory asked of, absolute: a relative one is this process's, which is nobody's. */
function directory(raw: unknown, name: string): string {
  const path = typeof raw === "string" ? raw : "";
  if (!isAbsolute(path)) throw badRequest(`${name} must be an absolute path`);
  return path;
}

export async function makeServices(options: ServiceOptions): Promise<Services> {
  const { paths, login } = options;
  // The daemon's environment is what it starts everything with: the login shell's PATH and
  // allowlisted variables are applied to it once, here.
  for (const [name, value] of Object.entries(login.overlay))
    process.env[name] = value;

  const own = defaultRuntimes
    .list()
    .filter((runtime) => !NOT_BUILT.has(runtime.id));
  let extra: Runtime[] = [];
  if (options.withRuntimes !== undefined && options.withRuntimes !== "") {
    // The host's own choice of file, on the user's machine: a CommonJS module exporting a
    // function of the oar namespace. (`import.meta.url` is this file's URL in the sources, and
    // the build gives the bundle the same for its own path.)
    const loaded = createRequire(import.meta.url)(
      options.withRuntimes,
    ) as (names: {
      oar: typeof import("@botiverse/oar");
      kernel: typeof import("@botiverse/oar/kernel");
    }) => Runtime[] | Promise<Runtime[]>;
    extra = await loaded({ oar: options.oar, kernel: options.kernel });
  }
  const registry = createRuntimeRegistry([...own, ...extra]);
  const machine = new Places({ home: homedir(), os: process.platform });
  const running = new Map<string, AbortController>();

  const env = (): NodeJS.ProcessEnv => process.env;
  const gitEnv = (): NodeJS.ProcessEnv => {
    const env: NodeJS.ProcessEnv = {};
    for (const [name, value] of Object.entries(process.env))
      if (!NOT_FOR_GIT.test(name)) env[name] = value;
    return {
      ...env,
      LC_ALL: "C",
      GIT_TERMINAL_PROMPT: "0",
      GIT_ASKPASS: "",
      SSH_ASKPASS: "",
      GIT_OPTIONAL_LOCKS: "0",
    };
  };
  const runtimeOf = (runtimeId: unknown): Runtime => {
    const runtime = registry.get(
      typeof runtimeId === "string" ? runtimeId : "",
    );
    if (runtime === undefined)
      throw new Refused(
        ErrorCode.unknown_runtime,
        NOT_BUILT.has(String(runtimeId))
          ? `${String(runtimeId)} is not in this build of the remote program`
          : `no runtime ${String(runtimeId)} on this machine`,
        { runtimes: registry.list().map((each) => each.id) },
      );
    return runtime;
  };

  return {
    paths,
    registry,
    login,
    env,
    async places(callId, op, hooks) {
      const controller = new AbortController();
      running.set(callId, controller);
      try {
        // A project's files, walked here as the host walks its own (`project-files.ts`): an op of
        // the host's own over `places.serve`, which `@eta/places` has not.
        if (op.op === "files") {
          if (op.limit !== undefined && !Number.isInteger(op.limit))
            throw badRequest(
              "files needs a whole number for its limit, or none",
            );
          return {
            ok: true,
            value: await walkProjectFiles(
              nodeProjectFilesFs,
              directory(op.path, "path"),
              op.limit,
            ),
          };
        }
        return await machine.serve(op, {
          signal: controller.signal,
          ...(hooks.emit === undefined ? {} : { emit: hooks.emit }),
        });
      } finally {
        running.delete(callId);
      }
    },
    cancelPlace(callId) {
      const controller = running.get(callId);
      if (controller === undefined) return false;
      controller.abort();
      return true;
    },
    async reposScan(raw) {
      const path = directory(raw, "path");
      try {
        return await scanNested(path, process.platform);
      } catch (error) {
        throw new Refused(ErrorCode.runtime_error, (error as Error).message);
      }
    },
    async reposRoot(raw) {
      const path = directory(raw, "path");
      return {
        root: await markerRoot(path),
        repository: await markedRepository(path),
      };
    },
    async git(ask) {
      const args = Array.isArray(ask.args)
        ? ask.args.filter((one): one is string => typeof one === "string")
        : [];
      if (args.length === 0 || args.length !== ask.args.length)
        throw badRequest("git.run needs arguments, all strings");
      const limit =
        ask.limitMs === undefined
          ? GIT_MS
          : Math.min(Math.max(ask.limitMs, 100), GIT_MS_MAX);
      const run = await runProgram("git", args, {
        cwd: directory(ask.cwd, "cwd"),
        env: gitEnv(),
        limitMs: limit,
        maxStdout: GIT_STDOUT,
        maxStderr: GIT_STDERR,
      });
      return {
        code: run.code,
        stdout: run.stdout,
        stderr: run.stderr,
        timedOut: run.timedOut,
        tooMuch: run.tooMuch,
        missing: run.missing,
        ms: run.ms,
      };
    },
    async worktree(method, params) {
      const root =
        typeof params.root === "string" && isAbsolute(params.root)
          ? params.root
          : paths.worktrees;
      try {
        if (method === "worktree.create")
          return await prepareWorktree(
            {
              projectPath: directory(params.projectPath, "projectPath"),
              projectId: String(params.projectId ?? ""),
              number: Number(params.number),
              root,
              ...(params.base === undefined || params.base === null
                ? {}
                : { base: String(params.base) }),
              ...(params.known === undefined || params.known === null
                ? {}
                : { known: String(params.known) }),
            },
            env(),
          );
        if (method === "worktree.remove")
          return {
            result: await removeWorktree(
              {
                projectPath: directory(params.projectPath, "projectPath"),
                path: directory(params.path, "path"),
              },
              env(),
            ),
          };
        if (method === "worktree.list")
          return {
            worktrees: await listWorktrees(
              directory(params.projectPath, "projectPath"),
              env(),
            ),
          };
      } catch (error) {
        if (error instanceof WorktreeFailure)
          throw new Refused(ErrorCode.runtime_error, error.message, {
            said: error.said,
          });
        throw error;
      }
      throw badRequest(`no method ${method}`);
    },
    async inventory(runtimeId) {
      const runtime = runtimeOf(runtimeId);
      const installation: InstallationSnapshot | undefined =
        await runtime.installation?.();
      const available =
        installation?.kind === "available" ? installation : undefined;
      return {
        id: runtime.id,
        brand: runtime.brand,
        execution: runtime.execution,
        placement: runtime.placement,
        minVersion: runtime.minVersion,
        verifiedPlatforms: runtime.verifiedPlatforms,
        installation,
        refusedSessionOptions: runtime.refusedSessionOptions ?? {},
        resumedSessionOptions: runtime.resumedSessionOptions ?? {},
        mcpToolsListChanged: runtime.mcpToolsListChanged,
        manualCompaction: runtime.manualCompaction,
        capabilities:
          available === undefined || runtime.sessionCapabilities === undefined
            ? undefined
            : runtime.sessionCapabilities(available),
        has: {
          listModels: runtime.listModels !== undefined,
          authStatus: runtime.authStatus !== undefined,
          install: runtime.install !== undefined,
          login: runtime.login !== undefined,
        },
      };
    },
    async models(runtimeId, installation) {
      const runtime = runtimeOf(runtimeId);
      if (runtime.listModels === undefined)
        throw new Refused(
          ErrorCode.unknown_runtime,
          `no models for ${runtime.id}`,
        );
      return (await runtime.listModels(
        installation as AvailableInstallation,
        {},
      )) as ListModelsResult;
    },
    async authStatus(runtimeId, installation) {
      const runtime = runtimeOf(runtimeId);
      if (runtime.authStatus === undefined)
        throw new Refused(
          ErrorCode.unknown_runtime,
          `no auth status for ${runtime.id}`,
        );
      return await runtime.authStatus(
        installation as AvailableInstallation,
        {},
      );
    },
    placesRunning: () => [...running.keys()],
  };
}
