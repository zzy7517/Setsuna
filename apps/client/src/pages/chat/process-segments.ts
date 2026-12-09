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
