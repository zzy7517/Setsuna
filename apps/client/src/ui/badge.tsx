import type { JSX, ViewStyle } from "nsh";
import type { IconName } from "../components/icons";
import type { light } from "../components/theme";
import { effect, reduceMotion, untracked, View } from "nsh";
import { motion, passing } from "../components/motion";
import { RollingNumber } from "../components/rolling-number";
import { colors, row } from "../components/theme";
import { icon, radius, space } from "../components/tokens";
import { Icon, Label } from "./text";

/** A round dot beside a name or a row: a state, an unread count's place. Every mark of a state
 * is this dot, as a task's status glyph is a circle and a badge is a pill. */
export const dotSize = 8;

export function StatusDot(props: {
  color: string;
  size?: number;
  opacity?: number;
  testID?: string;
}) {
  return (
    <View
      testID={props.testID}
      accessibilityElementsHidden
      style={{
        width: props.size ?? dotSize,
        height: props.size ?? dotSize,
        borderRadius: radius.pill,
        backgroundColor: props.color,
        opacity: props.opacity ?? 1,
        flexShrink: 0,
      }}
    />
  );
}

type BadgeTone = "neutral" | "blue" | "green" | "warning" | "red";

const softToneMap: Record<
  BadgeTone,
  {
    fill: keyof typeof light;
    text: keyof typeof light;
    border: keyof typeof light;
  }
> = {
  neutral: { fill: "selected", text: "mutedInk", border: "strong" },
  blue: { fill: "blueFill", text: "blue", border: "blue" },
  green: { fill: "greenFill", text: "green", border: "green" },
  warning: { fill: "warningFill", text: "warningInk", border: "warning" },
  red: { fill: "redFill", text: "red", border: "red" },
};

export function Badge(props: {
  /** What it says: a word, or a count as it is written (`99+`). Assistive technologies hear this
   * where `count` is given, whose digits are drawn and hidden from them. */
  label: string;
  /**
   * A count that changes where it stands (an unread count): its digits roll to a new value
   * (`RollingNumber`) instead of the badge's words being rewritten, so the badge keeps its place
   * and its size while the number passes 9 → 10 → 11. Left out, `label` is the badge's text,
   * written as it is.
   */
  count?: number;
  tone?: BadgeTone;
  /** Override semantic text color when domain status maps to a specific palette key. */
  textTone?: keyof typeof light;
  variant?: "soft" | "outline";
  size?: "caption" | "small";
  icon?: IconName;
  leading?: JSX.Element;
  style?: ViewStyle;
}) {
  const c = colors();
  const palette = () => softToneMap[props.tone ?? "neutral"];
  const outline = () => props.variant === "outline";
  const textTone = () => props.textTone ?? palette().text;
  const hasLeading = () =>
    props.icon !== undefined || props.leading !== undefined;
  // A count that comes into being fades in over `motion.badge` (`motion.badge`), the first one
  // beside a name included. Only while that plays does the badge carry an opacity of its own: at
  // rest it has none to bind, and with less motion asked for it is simply there.
  const entering = passing();
  effect(() => {
    if (untracked(() => reduceMotion())) return;
    void entering.play(
      {
        keyframes: { opacity: [0, 1] },
        duration: motion.badge,
        easing: motion.open,
      },
      true,
    );
  });
  return (
    <View
      accessibilityLabel={props.count !== undefined ? props.label : undefined}
      style={{
        ...row,
        paddingVertical: 1,
        paddingLeft: hasLeading() ? space[4] : space[8],
        paddingRight: space[8],
        gap: space[4],
        flexShrink: 0,
        backgroundColor: outline() ? c().canvas : c()[palette().fill],
        borderWidth: outline() ? 1 : 0,
        borderColor: c()[palette().border],
        borderRadius: radius.pill,
        ...props.style,
        ...entering.style(),
      }}
    >
      <If when={props.icon !== undefined}>
        <Icon name={props.icon!} size={icon.sm} tone={textTone()} />
      </If>
      {props.leading}
      <If
        when={props.count !== undefined}
        else={
          <Label
            variant={props.size ?? "small"}
            lines={1}
            tone={textTone()}
            style={{ flexShrink: 1, minWidth: 0 }}
          >
            {props.label}
          </Label>
        }
      >
        <RollingNumber
          value={props.count ?? 0}
          variant={props.size ?? "small"}
          tone={textTone()}
        />
      </If>
    </View>
  );
}
