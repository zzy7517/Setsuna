import type { MotionSpec, ViewStyle } from "nsh";
import { cleanup, createMotion, effect, reduceMotion, View } from "nsh";
import { motion } from "./motion";
import { border, radius, space } from "./tokens";
import { Skin } from "./window-style";
import { Screen } from "./theme";
import { dotSize } from "../ui/badge";

export { dotSize };

// The mark of a state (docs/DESIGN.md §9): a round dot in the state's colour, and never the
// colour alone. A state under way breathes and a state that failed is a cross; both are the
// dot's own, so wherever one is drawn the same two things are said. The breathing runs on the
// engine, like the spinner's turning, and is still when the user asks for less motion.

/** One breath of a dot that is under way: it dims to `motion.pulse.low` and comes back. */
const breath: MotionSpec = {
  keyframes: { opacity: [1, motion.pulse.low, 1] },
  duration: motion.pulse.ms,
  easing: "easeInOut",
};

/**
 * How a dot is drawn: a cross when the state failed and the dot has the room for one (a picker's
 * small dot stays a disc, a cross would not read at that size); breathing when the state is
 * under way and the user did not ask for less motion.
 */
export function dotFace(state: {
  failed?: boolean;
  running?: boolean;
  reduced: boolean;
  size: number;
}): { cross: boolean; moves: boolean } {
  return {
    cross: Boolean(state.failed) && state.size >= dotSize,
    moves: Boolean(state.running) && !state.reduced,
  };
}

/** A cross of two bars in the dot's room, each a little in from the dot's edge. */
function Cross(props: { size: number; color: string }) {
  const inset = Math.max(1, Math.round(props.size / 8));
  const thick = props.size >= space[16] ? border.thick : border.hair;
  const top = (props.size - thick) / 2;
  const bar = (turn: number): ViewStyle => ({
    position: "absolute",
    left: inset,
    right: inset,
    top,
    height: thick,
    borderRadius: radius.pill,
    backgroundColor: props.color,
    rotate: turn,
  });
  return (
    <>
      <View style={bar(45)} />
      <View style={bar(-45)} />
    </>
  );
}

export function StatusDot(props: {
  color: string;
  size?: number;
  opacity?: number;
  testID?: string;
  /** The state is under way (running, connecting, starting): the dot breathes, on the engine. */
  running?: boolean;
  /** The state failed or is blocked: a cross in the same colour, so it is not told by colour alone. */
  failed?: boolean;
}) {
  const skin = Skin();
  const layout = Screen();
  const pulse = createMotion();
  const size = () => props.size ?? dotSize;
  const face = () =>
    dotFace({
      failed: props.failed,
      running: props.running,
      reduced: reduceMotion(),
      size: size(),
    });
  // Asked for while it is drawn, too: with less motion asked for it stands at rest.
  effect(() => {
    if (!face().moves) {
      pulse.stop();
      pulse.reset();
      return;
    }
    void pulse.play({ ...breath, iterations: "infinite" });
  });
  cleanup(() => pulse.stop());
  const style = (): ViewStyle => ({
    width: size(),
    height: size(),
    borderRadius: layout() !== "phone" && skin() === "win98" ? 0 : radius.pill,
    backgroundColor: props.color,
    opacity: props.opacity ?? 1,
    flexShrink: 0,
    // A bound channel, even at rest, costs a layer of its own on the web; bound only while moving.
    ...(face().moves ? pulse.style : {}),
  });
  return (
    <View
      testID={props.testID}
      accessibilityElementsHidden
      style={
        face().cross ? { ...style(), backgroundColor: undefined } : style()
      }
    >
      <If when={face().cross}>
        <Cross size={size()} color={props.color} />
      </If>
    </View>
  );
}
