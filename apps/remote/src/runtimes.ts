/*
 * The runtimes a machine's daemon offers: oar's, except pi (its SDK is not in this build), plus
 * Cursor CLI (`cursor-cli.ts`, the one runtime this repository writes).
 */
import {
  createRuntimeRegistry,
  defaultRuntimes,
  type Runtime,
} from "@botiverse/oar";
import { cursorRuntime } from "./cursor-cli";

/**
 * Runtimes oar would list that this build cannot actually run: oar's `installation()` says pi is
 * available because it ships with oar, but its SDK is not bundled (a single file with it is 20 MB),
 * and a session on it would only fail.
 */
export const NOT_BUILT: ReadonlySet<string> = new Set(["pi"]);

export function machineRuntimes(extra: readonly Runtime[] = []) {
  return createRuntimeRegistry([
    ...defaultRuntimes.list().filter((runtime) => !NOT_BUILT.has(runtime.id)),
    cursorRuntime,
    ...extra,
  ]);
}
