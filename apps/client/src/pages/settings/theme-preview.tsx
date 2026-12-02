import type { JSX } from "nsh";
import type { light } from "../../components/theme";
import { View } from "nsh";
import { Card } from "../../ui";
import { Label } from "../../ui/text";
import { radius, space } from "../../components/tokens";

/**
 * What each part of the window in little takes of the box it is drawn in. They are shares of a
 * picture, not lengths a control is sized by, so they are named here, once.
 */
const share = {
  /** The sidebar, of the window. */
  sidebar: "26%",
  /** A group's name in the sidebar, and the line of its preview under it. */
  groupName: "70%",
  groupLine: "85%",
  /** The user's message, kept to the right of the page. */
  userMessage: "58%",
  /** A reply's three lines of text, the longest first. */
  reply: ["92%", "74%", "48%"],
} as const;

/**
 * A window in little, drawn in the colors it is given: the sidebar with a chosen row, a message
 * of the user's, a few lines of a reply, and the composer with its send dot. Appearance shows the
 * color modes as three of these, each in the chosen theme's own light and dark colors, so a mode
 * is chosen by how it reads rather than by its name. "Follow system" is two halves, light and
 * dark, side by side.
 */
export function ThemeWindow(props: { colors: readonly (typeof light)[] }) {
  const width =
    props.colors.length === 2 ? ("50%" as const) : ("100%" as const);
  return (
    <View
      style={{
        flexDirection: "row",
        width: "100%",
        height: "100%",
        overflow: "hidden",
        borderRadius: radius.sm,
      }}
    >
      <Each of={[...props.colors]}>
        {(c) => (
          <View
            accessibilityElementsHidden
            style={{
              width,
              height: "100%",
              flexDirection: "row",
              backgroundColor: c().canvas,
            }}
          >
            <View
              style={{
                width: share.sidebar,
                height: "100%",
                paddingTop: space[8],
                paddingHorizontal: space[4],
                gap: space[4],
                backgroundColor: c().surface,
                borderRightWidth: 1,
                borderColor: c().border,
              }}
            >
              <View
                style={{
                  height: space[4],
                  borderRadius: radius.sm,
                  backgroundColor: c().selected,
                }}
              />
              <View
                style={{
                  height: space[4],
                  width: share.groupName,
                  borderRadius: radius.sm,
                  backgroundColor: c().strong,
                }}
              />
              <View
                style={{
                  height: space[4],
                  width: share.groupLine,
                  borderRadius: radius.sm,
                  backgroundColor: c().strong,
                }}
              />
            </View>
            <View
              style={{
                flex: 1,
                height: "100%",
                paddingTop: space[8],
                paddingHorizontal: space[8],
                gap: space[4],
              }}
            >
              <View
                style={{
                  alignSelf: "flex-end",
                  width: share.userMessage,
                  height: space[8],
                  borderRadius: radius.sm,
                  backgroundColor: c().selected,
                }}
              />
              <Each of={share.reply}>
                {(line) => (
                  <View
                    style={{
                      width: line(),
                      height: space[4],
                      borderRadius: radius.pill,
                      backgroundColor: c().strong,
                    }}
                  />
                )}
              </Each>
              <View style={{ flex: 1 }} />
              <View
                style={{
                  marginBottom: space[4],
                  height: space[16],
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "flex-end",
                  paddingRight: space[4],
                  borderWidth: 1,
                  borderColor: c().strong,
                  borderRadius: radius.md,
                }}
              >
                <View
                  style={{
                    width: space[8],
                    height: space[8],
                    borderRadius: radius.pill,
                    backgroundColor: c().button,
                  }}
                />
              </View>
            </View>
          </View>
        )}
      </Each>
    </View>
  );
}

/** The preview's height: a window of the sidebar, two messages and the composer, in little. */
export const themeWindowHeight = 112;

/**
 * One of the three color modes: its window above its name. The chosen one has the ink line
 * (`Card selected`); the whole tile chooses it.
 */
export function ModePreview(props: {
  label: string;
  selected: boolean;
  colors: readonly (typeof light)[];
  onSelect: () => void;
  children?: JSX.Element;
}) {
  return (
    <View style={{ flex: 1, minWidth: 0, gap: space[8] }}>
      <Card
        selected={props.selected}
        padding={space[4]}
        accessibilityLabel={props.label}
        onPress={props.onSelect}
        style={{ height: themeWindowHeight }}
      >
        <ThemeWindow colors={props.colors} />
      </Card>
      <View
        style={{
          flexDirection: "row",
          justifyContent: "center",
          gap: space[4],
        }}
      >
        <Label
          variant="small"
          tone={props.selected ? "ink" : "muted"}
          lines={1}
        >
          {props.label}
        </Label>
        {props.children}
      </View>
    </View>
  );
}
