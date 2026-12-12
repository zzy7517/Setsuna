import type { JSX, ViewStyle } from "nsh";
import type { PaletteId } from "./palettes";
import type { light } from "./theme";
import { context } from "nsh";
import { mix } from "./palettes";
import { Fonts } from "./theme";
import { border, radius } from "./tokens";

export const Skin = context<() => PaletteId>(() => "default");
export const classic = (skin: PaletteId) => skin === "xp" || skin === "win98";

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
    const id = props.paletteId();
    if (fonts.interface || !classic(id)) return fonts;
    return { ...fonts, interface: id === "xp" ? "Tahoma" : "MS Sans Serif" };
  };
  return (
    <Skin.Provider value={props.paletteId}>
      <FontPreferences.Provider value={props.fonts}>
        <Fonts.Provider value={faces}>{props.children}</Fonts.Provider>
      </FontPreferences.Provider>
    </Skin.Provider>
  );
}

export function corner(skin: PaletteId, size: "sm" | "md" | "lg" | "xl") {
  if (skin === "win98") return 0;
  if (skin === "xp") return size === "md" ? radius.sm : 0;
  return radius[size];
}

const white = "#ffffff";
const black = "#000000";
const luna = "#0054e3";
const navy = "#000080";
const closeRed = "#c6330b";

export const titleInk = white;
export const captionButtonInk = (skin: PaletteId) =>
  skin === "xp" ? white : black;

export function captionStyle(skin: PaletteId): ViewStyle {
  const xp = skin === "xp";
  return {
    backgroundColor: xp ? luna : navy,
    backgroundImage: xp
      ? "linear-gradient(180deg, #4b9bff 0%, #0054e3 12%, #0044c7 60%, #0064ef 92%, #003399 100%)"
      : "linear-gradient(90deg, #000080 0%, #075392 75%, #16639f 100%)",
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
): ViewStyle {
  if (!classic(skin)) return {};
  const base = primary ? c.brand : c.canvas;
  if (skin === "win98") return bevel(base, pressed);
  const top = mix(white, base, primary ? 0.12 : 0.5);
  const bottom = mix(black, base, 0.09);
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
