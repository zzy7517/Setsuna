/*
 * `@setsuna/remote`: the wire protocol the host speaks with the remote program (`protocol.ts`),
 * the walk of a project's files that both make the same way (`project-files.ts`), and the
 * program itself, which is run on the machines reached over ssh and bundled by `scripts/remote.mjs`.
 */
export * from "./protocol";
export type { DaemonEnd, DaemonOptions } from "./daemon/daemon";
