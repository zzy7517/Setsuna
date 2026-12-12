import { AgentFace } from "./agent-face";

/**
 * The agent's face, the same picture `AgentFace` draws. Pixelbot is a still
 * picture, so `animate` does not change it: the blink and the breathe belonged
 * to the previous faces and are not part of this one. Not used on any screen
 * yet. Which faces should move is still to be decided.
 * @public
 */
export function AnimatedAgentFace(props: {
  id?: string | null;
  seed?: string;
  size?: number;
  /** On by default. A Pixelbot does not move, so this holds the same picture. */
  animate?: boolean;
}) {
  return <AgentFace id={props.id} seed={props.seed} size={props.size} />;
}
