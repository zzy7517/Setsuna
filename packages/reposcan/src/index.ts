/*
 * The git repositories of a machine as its filesystem shows them: where a directory's repository
 * is by its markers (`markers.ts`), and the repositories inside a folder (`scan.ts`). Read here
 * by the host on its own machine, and by the remote program on a machine reached over ssh: one
 * set of rules for both.
 */
export { compareKey, markerRoot, markedRepository, realPath } from "./markers";
export { MAX_DEPTH, MAX_REPOSITORIES, scanNested } from "./scan";
