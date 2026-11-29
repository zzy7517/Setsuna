/*
 * How agents on a machine may act: the one place the policy is written.
 *
 * As on the host's own machine, where nothing is set and oar's default stands: a session runs
 * with every gate open (oar's own word for it is YOLO; its adapters give each CLI its bypass flag,
 * `claude --dangerously-skip-permissions` among them, and ask for no sandbox), because nobody
 * sits at an approval prompt for a task, here or there: a gate would be a hang, not safety
 * (`@botiverse/oar`, `contracts/session-options.d.ts`, `nativePermissions`). What a task may do
 * is asked of the user by the host's own tools over the bridge (`answerQuestion`, the task board).
 *
 * The daemon opens every session with these options over whatever the host sends, so a change here
 * is a change on every machine: `nativePermissions: "inherit"` leaves each CLI's own permission,
 * approval and sandbox configuration in charge instead of injecting the bypass flags.
 */
import type { SessionOptions } from "@botiverse/oar";

/** The options every session on a machine is opened with, after the host's. */
export const PERMISSIONS: Readonly<Pick<SessionOptions, "nativePermissions">> =
  Object.freeze({});
