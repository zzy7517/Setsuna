import type { JSX, ViewStyle } from "nsh";
import { View } from "nsh";
import { grow, Screen } from "../components/theme";
import { space } from "../components/tokens";
import { Label } from "./text";

/** How wide an empty state's description runs: `narrow` by default (320), `wide` (448) in a main
 * column. */
export const emptyWidth = { narrow: 320, wide: 448 } as const;

/**
 * An empty state (DESIGN §10, §13): centred grey text that says what can be done here, and at
 * most one button, passed as its children. No illustration. A region that also loads and fails
 * is drawn by `components/empty-state.tsx`, which uses this for its page size.
 */
export function Empty(props: {
  title: string;
  description?: string;
  /** `ink` when what the region waited for did not load, so a failure does not read as "nothing
   * here"; `muted` when there is nothing. */
  tone?: "ink" | "muted";
  width?: keyof typeof emptyWidth;
  /** A search or a filter's no-result: say it politely to a screen reader as it changes. */
  announce?: boolean;
  /** At most one button. */
  children?: JSX.Element;
  testID?: string;
  style?: ViewStyle;
}) {
  const layout = Screen();
  const phone = () => layout() === "phone";
  return (
    <View
      testID={props.testID}
      accessibilityLiveRegion={props.announce ? "polite" : undefined}
      style={{
        ...grow,
        justifyContent: "center",
        alignItems: "center",
        gap: space[8],
        paddingHorizontal: phone() ? space[16] : space[24],
        paddingVertical: phone() ? space[32] : space[48],
        ...props.style,
      }}
    >
      <Label
        variant="body"
        tone={props.tone ?? "muted"}
        style={{ textAlign: "center" }}
      >
        {props.title}
      </Label>
      <If when={props.description}>
        <Label
          variant="small"
          tone="muted"
          style={{
            textAlign: "center",
            maxWidth: emptyWidth[props.width ?? "narrow"],
          }}
        >
          {props.description}
        </Label>
      </If>
      {props.children}
    </View>
  );
}
