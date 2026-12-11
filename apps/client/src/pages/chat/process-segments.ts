import type { RunBlock } from "@eta/client-contracts";

/** One thinking process of a reply: the steps since it began, or since the last insert. */
export interface ProcessSegment {
  /** Stable for the life of the segment: `"start"`, or the steer that opened it. */
  id: string;
  steps: RunBlock[];
}

/**
 * The thinking processes of one reply. An insert (a steer) ends the process underway and starts
 * another, so what follows is its own process rather than a mark inside the one already going.
 * A process with no steps yet is kept only when it is the one still open (`keepEmptyTail`): a
 * live reply shows that the new process has started, and a finished reply does not end on an
 * empty one.
 */
export function processSegments(
  steps: readonly RunBlock[],
  keepEmptyTail: boolean,
): ProcessSegment[] {
  const segments: ProcessSegment[] = [{ id: "start", steps: [] }];
  for (const step of steps) {
    if (step.type === "steer") {
      segments.push({ id: step.id, steps: [] });
      continue;
    }
    segments.at(-1)!.steps.push(step);
  }
  return segments.filter(
    (segment, index) =>
      segment.steps.length > 0 ||
      (keepEmptyTail && index === segments.length - 1),
  );
}

/** A process, or the insert that ended one and started the next. `index` counts steers in order. */
export type ProcessPiece =
  | { type: "segment"; segment: ProcessSegment }
  | { type: "insert"; index: number };

/**
 * The same processes as `processSegments`, with a place for each insert between them.
 * The Nth steer takes the Nth insert. An empty process an insert left behind is still dropped, and
 * the inserts that met there stay, in order. Inserts the run has not marked yet sit at the open
 * end: before the process when it has no steps, after it when it already has some.
 */
export function processPieces(
  steps: readonly RunBlock[],
  insertCount: number,
  keepEmptyTail: boolean,
): ProcessPiece[] {
  const pieces: ProcessPiece[] = [];
  let segment: ProcessSegment = { id: "start", steps: [] };
  let steerAt = 0;
  // The insert belongs to the steer that cut the process, so it is emitted there: after the
  // process it ended, and before the one it started. An empty process is not emitted, and the
  // inserts that met on it stay in that gap.
  const takeInsert = () => {
    if (steerAt < insertCount) pieces.push({ type: "insert", index: steerAt });
    steerAt += 1;
  };
  for (const step of steps) {
    if (step.type !== "steer") {
      segment.steps.push(step);
      continue;
    }
    if (segment.steps.length > 0) pieces.push({ type: "segment", segment });
    takeInsert();
    segment = { id: step.id, steps: [] };
  }
  if (segment.steps.length > 0 || keepEmptyTail)
    pieces.push({ type: "segment", segment });
  if (steerAt >= insertCount) return pieces;
  const extra: ProcessPiece[] = [];
  for (let index = steerAt; index < insertCount; index++)
    extra.push({ type: "insert", index });
  const last = pieces.at(-1);
  if (last?.type === "segment" && last.segment.steps.length === 0)
    pieces.splice(pieces.length - 1, 0, ...extra);
  else pieces.push(...extra);
  return pieces;
}
