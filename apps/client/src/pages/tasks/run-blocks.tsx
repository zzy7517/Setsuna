import type {
  TaskRunView,
  TranscriptSection,
  ViewCore,
} from "@eta/client-contracts";
import { logBlocks } from "@eta/client-contracts";
import { followSession, useHost } from "../../services/host";

/** The log blocks of one run, from its session, bounded by the next run that shares it. */
export function useRunBlocks(
  run: () => TaskRunView,
  nextRunAt: () => number | undefined,
) {
  const host = useHost();
  followSession(() => run().sessionId ?? undefined);
  const target = () => {
    const id = run().sessionId;
    return id ? `sessions.${id}` : "";
  };
  const transcript = () =>
    target()
      ? host.section<TranscriptSection>(target(), "transcript")
      : undefined;
  const streaming = () =>
    run().status === "running"
      ? host.section<ViewCore>(target(), "core")?.streaming
      : undefined;
  const blocks = () => {
    if (!target()) return [];
    const messages = transcript()?.messages ?? [];
    const current = run();
    const from = current.startedAt ?? current.createdAt;
    const until = nextRunAt() ?? Number.POSITIVE_INFINITY;
    return logBlocks(
      messages.filter((entry) => entry.at >= from && entry.at < until),
      streaming(),
    );
  };
  const loaded = () => !target() || transcript() !== undefined;
  return { blocks, loaded };
}
