import type { TaskActor } from "@eta/client-contracts";
import { View } from "nsh";
import { colors, Label, row } from "../../components";
import { AgentFace, UserFace } from "../../components/agent-face";
import { avatar, space, weight } from "../../components/tokens";
import { uiText } from "../../i18n";
import { PRODUCT } from "../../product";
import { useHost } from "../../services/host";

type AgentLookup = (
  id: string | null | undefined,
) => { name: string } | undefined;

/**
 * Who an actor is: me, an agent by name (or as deleted once the host no longer knows it), or the
 * app, for what the host wrote itself. (eta says its own name there; this client says its.)
 */
export function actorLabel(actor: TaskActor, agent: AgentLookup) {
  if (actor.kind === "user") return uiText("taskMe");
  if (actor.kind === "system") return PRODUCT;
  return agent(actor.agentId)?.name ?? uiText("taskDeletedAgent");
}

/** A row's secondary line: who it is for and who made it, the maker labelled; one mention when they are the same. */
export function ownerLine(
  task: { createdBy: TaskActor; assigneeAgentId: string | null },
  agent: AgentLookup,
) {
  const creator = uiText("taskCreatorValue", {
    name: actorLabel(task.createdBy, agent),
  });
  const assignee = task.assigneeAgentId;
  if (!assignee || assignee === task.createdBy.agentId) return creator;
  return `${actorLabel({ kind: "agent", agentId: assignee }, agent)} · ${creator}`;
}

/** An actor as a face and a name: its own face for an agent, the user's for anyone else. */
export function ActorName(props: { actor: TaskActor; size: number }) {
  const host = useHost();
  return (
    <View style={{ ...row, gap: space[4], flex: 1, minWidth: 0 }}>
      {props.actor.kind === "agent" ? (
        <AgentFace id={props.actor.agentId} size={props.size} />
      ) : (
        <UserFace size={props.size} />
      )}
      <Label
        variant="small"
        weight={weight.strong}
        lines={1}
        style={{ flexShrink: 1 }}
      >
        {actorLabel(props.actor, host.agent)}
      </Label>
    </View>
  );
}
