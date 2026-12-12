import type { JSX, ViewStyle } from "nsh";
import type { PaletteId } from "./palettes";
import type { light } from "./theme";
import { context } from "nsh";
import { mix } from "./palettes";
import { Fonts } from "./theme";
import { border, control, radius } from "./tokens";

export const Skin = context<() => PaletteId>(() => "default");
export const classic = (skin: PaletteId) => skin === "xp" || skin === "win98";

export function windowFont(skin: PaletteId) {
  if (skin === "xp") return "Tahoma";
  if (skin === "win98") return "MS Sans Serif";
  return undefined;
}

type Faces = { interface: string; mono: string };
// Appearance edits the user's own preferences, not the current window's fallback font.
export const FontPreferences = context<() => Faces>(() => ({
  interface: "",
  mono: "",
}));

export function WindowTheme(props: {
  paletteId: () => PaletteId;
  fonts: () => Faces;
  children?: JSX.Element;
}) {
  const faces = () => {
    const fonts = props.fonts();
    const fallback = windowFont(props.paletteId());
    return fonts.interface || !fallback
      ? fonts
      : { ...fonts, interface: fallback };
  };
  return (
    <Skin.Provider value={props.paletteId}>
      <FontPreferences.Provider value={props.fonts}>
        <Fonts.Provider value={faces}>{props.children}</Fonts.Provider>
      </FontPreferences.Provider>
    </Skin.Provider>
  );
}

export function corner(skin: PaletteId, size: keyof typeof radius) {
  if (skin === "win98") return 0;
  if (skin === "xp") return size === "md" || size === "pill" ? radius.sm : 0;
  return radius[size];
}

const white = "#ffffff";
const black = "#000000";
const luna = "#0054e3";
const inactive = "#686868";
const navy = "#000080";
const closeRed = "#c6330b";

export const titleInk = white;

/** Hover can replace the whole gradient. Keep the glyph legible on the solid
 * button face, and leave the palette's ordinary ink for the hover hint. */
export function captionControls(
  skin: PaletteId,
  c: typeof light,
  close: boolean,
) {
  const xp = skin === "xp";
  return {
    ...c,
    buttonInk: xp ? white : black,
    selected: xp ? (close ? closeRed : luna) : c.selected,
    ring: titleInk,
  };
}

export function captionHeight(skin: PaletteId) {
  return skin === "win98" ? control.md : control.lg;
}

export function captionStyle(skin: PaletteId, focused = true) {
  const xp = skin === "xp";
  if (!xp && !focused) return { backgroundColor: inactive } satisfies ViewStyle;
  return {
    backgroundColor: xp ? luna : navy,
    backgroundImage: xp
      ? "linear-gradient(180deg, #4b9bff 0%, #0054e3 12%, #0044c7 60%, #0064ef 92%, #003399 100%)"
      : "linear-gradient(90deg, #000080, #1084d0)",
  } satisfies ViewStyle;
}

/** A one-pixel step of a raised or sunken status field. */
export function classicEdge(inset: boolean): ViewStyle {
  const shadow = "#808080";
  return {
    borderWidth: border.hair,
    borderTopColor: inset ? shadow : white,
    borderLeftColor: inset ? shadow : white,
    borderBottomColor: inset ? white : shadow,
    borderRightColor: inset ? white : shadow,
  };
}

/** Light comes from the top left. A pressed control reverses the two edges. */
function bevel(base: string, inset: boolean): ViewStyle {
  const shine = mix(white, base, 0.88);
  const shade = mix(black, base, 0.72);
  return {
    borderWidth: border.thick,
    borderTopColor: inset ? shade : shine,
    borderLeftColor: inset ? shade : shine,
    borderBottomColor: inset ? shine : shade,
    borderRightColor: inset ? shine : shade,
  };
}

export function captionButton(skin: PaletteId, close: boolean): ViewStyle {
  const face = "#c0c0c0";
  if (skin === "win98") return { backgroundColor: face, ...bevel(face, false) };
  return {
    borderRadius: radius.sm,
    borderWidth: border.hair,
    borderColor: white,
    backgroundColor: close ? closeRed : luna,
    backgroundImage: close
      ? "linear-gradient(135deg, #ff9974, #d73610 65%, #ad2607)"
      : "linear-gradient(135deg, #86baff, #175fe4 65%, #003296)",
  };
}

export function windowEdge(skin: PaletteId, c: typeof light): ViewStyle {
  if (skin === "win98") return bevel(c.canvas, false);
  if (skin === "xp") return { borderWidth: border.thick, borderColor: luna };
  return {};
}

export function buttonFace(
  skin: PaletteId,
  c: typeof light,
  primary: boolean,
  pressed = false,
  hovered = false,
): ViewStyle {
  if (!classic(skin)) return {};
  const face = primary ? c.brand : c.canvas;
  if (skin === "win98") return bevel(face, pressed);
  // Luna's opaque gradient covers the ordinary hover background.
  const base =
    hovered && !pressed
      ? mix(primary ? black : white, face, primary ? 0.15 : 0.4)
      : face;
  const top = mix(white, base, primary ? 0.12 : 0.5);
  const bottom =
    hovered && !primary && !pressed ? "#f5b731" : mix(black, base, 0.09);
  return {
    borderColor: primary ? c.brand : c.ring,
    backgroundImage: `linear-gradient(${pressed ? 0 : 180}deg, ${top}, ${base} 65%, ${bottom})`,
  };
}

export function inputFace(skin: PaletteId, c: typeof light): ViewStyle {
  if (skin === "win98") return bevel(c.canvas, true);
  if (skin === "xp") return { borderColor: c.strong };
  return {};
}

/** Highlight the inner lip of the 98 recess without changing the text area's size. */
export function inputFocus(skin: PaletteId, c: typeof light): ViewStyle {
  if (skin === "win98") {
    return {
      outlineStyle: "solid",
      outlineWidth: border.hair,
      outlineOffset: -(border.thick + border.hair),
      outlineColor: c.ring,
    };
  }
  return { borderColor: skin === "xp" ? c.ring : c.ink };
}
