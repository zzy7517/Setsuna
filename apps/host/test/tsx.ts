/*
 * A program of the tests, run by node with tsx's hooks as tsx's own wrapper gives them, but in a
 * process of our own: for a host that is to be stopped from outside (`child-host.ts`,
 * `main.test.ts`). Under `tsx`'s `cli.mjs` it would run in a process the wrapper starts, whose
 * end the wrapper's would hide; and the wrapper answers the signals sent to both in its own way
 * (one sent again when the host was busy, then a kill), where these tests look at the host's
 * answer alone.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/** `script`, run with `args`; what it says is read on its pipes. `env` replaces this process's. */
export function tsxChild(
  script: string,
  args: readonly string[],
  options: { env?: NodeJS.ProcessEnv } = {},
): ChildProcess {
  const tsx = join(import.meta.dirname, "..", "node_modules", "tsx", "dist");
  return spawn(
    process.execPath,
    [
      "--require",
      join(tsx, "preflight.cjs"),
      "--import",
      pathToFileURL(join(tsx, "loader.mjs")).href,
      script,
      ...args,
    ],
    {
      stdio: ["ignore", "pipe", "pipe"],
      ...(options.env === undefined ? {} : { env: options.env }),
    },
  );
}
