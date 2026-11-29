/*
 * `@setsuna/remote`: the wire protocol the host speaks with the remote program (`protocol.ts`,
 * which the host imports and nothing else here needs), and the program itself, which is run on
 * the machines reached over ssh and bundled by `scripts/remote.mjs`.
 */
export * from "./protocol";
export type { DaemonEnd, DaemonOptions } from "./daemon/daemon";
