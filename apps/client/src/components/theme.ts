import type { TextStyle, ViewStyle } from "nsh";
import type { PaletteId } from "./palettes";
import { localPalette, setPalette } from "./palettes";
import { isLocalId } from "./local-themes";
import type { DensityName } from "./tokens";
import { context } from "nsh";
import geist from "../../assets/Geist-Regular.woff2";
// Two families, five faces: an imported font registers under the family name and the weight
// inside its file. Geist's Medium (500) and SemiBold (600) join the Regular above, as JetBrains
// Mono's Bold (700) joins its Regular; so a `fontWeight` of 500 or 600 draws a face of its own
// in the interface, and 600 draws Bold in monospace, never a bold the platform synthesizes.
import "../../assets/Geist-Medium.woff2";
import "../../assets/Geist-SemiBold.woff2";
import jetbrains from "../../assets/JetBrainsMono-Regular.woff2";
import "../../assets/JetBrainsMono-Bold.woff2";
import { border, densities, focus } from "./tokens";

/**
 * The app's own palette, light and dark, taken from the icon: a winter sky's white, the blue its
 * shadows go, and ink-black hair. The page is the sky lit (`canvas`), the shell around it is the
 * sky in shadow one step colder and darker (`surface`), and the text is the ink (`ink`). Nothing
 * is tinted for decoration: the hue is in the ground, and the only colours that mean anything are
 * the four states and the brand, which in this palette is the button's own ink (`brand`).
 * `mono` is the same table with the hue taken out.
 */
export const light = {
  canvas: "#fafbfd",
  surface: "#e8edf4",
  selected: "#dce4ee",
  /** The line of a focused or chosen thing: the box being typed in, the selected chip. Never a
   * resting line (that is `border`). */
  ink: "#0e141b",
  muted: "#586472",
  mutedInk: "#2c3742",
  faint: "#78848f",
  /** The resting line of a container: a box, a row, a chip. One line round the surfaces of a group,
   * so they read as one column and not as unrelated boxes. */
  border: "#dbe2eb",
  /** The line of a hovered container, or of a small control (a checkbox square, an icon button).
   * Never a resting container's line: one step darker at rest makes that box the odd one out of
   * its group. */
  strong: "#c2cbd7",
  button: "#121a24",
  buttonInk: "#ffffff",
  /** The palette's one colour of its own, in the three places DESIGN §3 gives it: the ground of
   * the primary button and of an unread count, and the edge of the sidebar's chosen row. Here it
   * is the button's ink: this palette has no colour but the four states. */
  brand: "#121a24",
  blue: "#1d6ea8",
  blueFill: "#e4edf5",
  green: "#256f4a",
  greenFill: "#e5eeec",
  /** The design's state-warning: a warning's border, mark or line of text. */
  warning: "#8a5c0b",
  /** The design's state-warning-ink: text on or beside a warning. */
  warningInk: "#7d5408",
  /** The ground of a warning (a status chip, a draft that lost its connection). */
  warningFill: "#f0ece5",
  /** The border of a warning bar (state-warning at 40%). */
  warningLine: "#b07a2a66",
  red: "#b02631",
  redFill: "#f3e6e9",
  /** The design's --color-ring: the keyboard focus ring. */
  ring: "#5c6875",
  /** A row's ground between `canvas` and `selected`: hovered or pressed in a list. */
  selectedSoft: "#dce4ee80",
  /** The design's --color-overlay: the foreground at 3%, a faint wash over a part. */
  overlay: "#0e141b08",
  /** The scrim of a desktop dialog (12%). */
  scrim: "#0000001e",
  /** The foreground at 16%: the scrim of phone sheets, tablet drawers and
   * tablet dialogs. Desktop dialogs use `scrim`. */
  sheetScrim: "#0e141b29",
  /** The design's --color-highlight: what a search matched, marked. */
  highlight: "#d3e3f5",
};

/** The same palette at night: the sky after dark, which is a blue-black and not a grey one. */
const dark: typeof light = {
  canvas: "#101820",
  surface: "#0a1016",
  selected: "#1d2833",
  ink: "#eaf0f6",
  muted: "#93a1ae",
  mutedInk: "#c4ceda",
  faint: "#6c7a88",
  border: "#ffffff1a",
  strong: "#33404d",
  button: "#eaf0f6",
  buttonInk: "#101820",
  brand: "#eaf0f6",
  blue: "#5fa8db",
  blueFill: "#1d3244",
  green: "#57b98c",
  greenFill: "#1d3437",
  warning: "#dcae62",
  warningInk: "#d89b3a",
  warningFill: "#2f2e24",
  warningLine: "#d89b3a66",
  red: "#f26e78",
  redFill: "#3a2830",
  ring: "#7a8794",
  selectedSoft: "#1d283380",
  overlay: "#eaf0f608",
  scrim: "#00000048",
  sheetScrim: "#0a101699",
  highlight: "#1e3a56",
};

/**
 * The plain palette: black, white and the greys between them, with no hue in any of the three,
 * and the four states the interface has always used. For whoever wants the palette to get out of
 * the way; it is the whole of the "black and white" one.
 */
const monoLight: typeof light = {
  canvas: "#ffffff",
  surface: "#f4f4f4",
  selected: "#e9e9e9",
  ink: "#000000",
  muted: "#666666",
  mutedInk: "#333333",
  faint: "#777777",
  border: "#e4e4e4",
  strong: "#cccccc",
  button: "#000000",
  buttonInk: "#ffffff",
  brand: "#000000",
  blue: "#006cb5",
  blueFill: "#e6f1f8",
  green: "#067a3d",
  greenFill: "#e7f2ec",
  warning: "#8f5900",
  warningInk: "#804f00",
  warningFill: "#f1ede3",
  warningLine: "#8f590066",
  red: "#b81f2b",
  redFill: "#f4e7e9",
  ring: "#767676",
  selectedSoft: "#e9e9e980",
  overlay: "#00000008",
  scrim: "#0000001e",
  sheetScrim: "#00000029",
  highlight: "#f5e6a8",
};

/** The same, at night: the page a hair above black, the shell black itself. */
const monoDark: typeof light = {
  canvas: "#0a0a0a",
  surface: "#000000",
  selected: "#1c1c1c",
  ink: "#ffffff",
  muted: "#a1a1a1",
  mutedInk: "#d4d4d4",
  faint: "#858585",
  border: "#ffffff1a",
  strong: "#3d3d3d",
  button: "#ffffff",
  buttonInk: "#000000",
  brand: "#ffffff",
  blue: "#6fb8f0",
  blueFill: "#152430",
  green: "#57c08a",
  greenFill: "#14261c",
  warning: "#e3b15e",
  warningInk: "#de9300",
  warningFill: "#2b2519",
  warningLine: "#de930066",
  red: "#ff6b77",
  redFill: "#33191d",
  ring: "#7a7a7a",
  selectedSoft: "#1c1c1c80",
  overlay: "#ffffff08",
  scrim: "#00000048",
  sheetScrim: "#00000099",
  highlight: "#4a3f14",
};

export const mono = { light: monoLight, dark: monoDark };

export const Palette = context<() => typeof light>(() => light);

/**
 * The colors of `mode` in a palette: `default` is the app's own and `mono` its greys; each of the
 * other built-in ones is a `ThemeColors` pair drawn by `ofSet` (`palettes.ts`); a theme of the
 * user's own (`local:…`) has what its file gave, its one set drawn for both modes when it has
 * but one, and the app's own until the device has said what it is.
 */
export const palette = (
  mode: "light" | "dark",
  paletteId: PaletteId = "default",
): typeof light =>
  paletteId === "mono"
    ? mode === "dark"
      ? mono.dark
      : mono.light
    : paletteId === "default"
      ? mode === "dark"
        ? dark
        : light
      : isLocalId(paletteId)
        ? (localPalette(paletteId, mode) ?? (mode === "dark" ? dark : light))
        : setPalette(paletteId, mode);

export function colors() {
  return Palette();
}

/** The design's keyboard focus, in `ring`: 2px outside the view, or `inset` 1px inside it for a
 * row against an edge that would cut a ring outside it off (tokens.ts `focus`).
 * Only keyboard focus shows it (`focusVisibleStyle`); a press shows none. */
export function focusRing(
  c: typeof light,
  kind: "ring" | "inset" = "ring",
): ViewStyle {
  return {
    ...(kind === "inset" ? focus.ringInset : focus.ring),
    outlineColor: c.ring,
  };
}

/**
 * The edge of a row chosen in the sidebar: 2px of `brand` down its left side, one of the three
 * places the brand shows (DESIGN §3). A row that is not chosen keeps that room, clear, so
 * choosing a row moves nothing in any of them: the edge comes out of the row's own left padding,
 * `padding`, which its content keeps whole.
 */
export function chosenEdge(
  c: typeof light,
  chosen: boolean,
  padding: number,
): ViewStyle {
  return {
    borderLeftWidth: border.thick,
    borderLeftColor: chosen ? c.brand : "transparent",
    paddingLeft: padding - border.thick,
  };
}

export const row: ViewStyle = { flexDirection: "row", alignItems: "center" };

export const grow: ViewStyle = { flex: 1, minWidth: 0, minHeight: 0 };

export const fill: ViewStyle = {
  position: "absolute",
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
};

/*
 * What the app is drawn in: two voices.
 *
 * What people read is set in Geist (three faces, Regular, Medium and SemiBold, 138 KB together),
 * and what machines name is set in JetBrains Mono (Regular and Bold, 187 KB): code, a path, a
 * branch, a hash, a shortcut. Both are under the SIL Open Font License (VENDORED.md). Neither
 * has Chinese, Chinese punctuation or emoji: a glyph the first face lacks comes from the system,
 * one at a time, from the system's own faces next, then from what the system draws Chinese with.
 * So Latin is the same on every machine, and Chinese is each system's.
 *
 * Geist has Latin in both of its ranges and the signs prose uses (728 codepoints). JetBrains
 * Mono has Latin, Greek and Cyrillic, arrows, box-drawing and the other signs of a terminal
 * (1,363 codepoints), and its code ligatures (`calt`) are on: `=>`, `!=`, `>=` and `->` are each
 * drawn as one glyph. nsh has no setting to turn them off.
 *
 * The interface itself is not monospace, as eta's was: in Chinese that is two faces in every
 * sentence, a monospace one for Latin and the system's for Han, and two weights (Regular and
 * Bold) for all of a page's hierarchy. A proportional face with three reads as one.
 *
 * To ship another face: put a font file that may be redistributed (with its licence) under
 * `assets/`, import it above as these are (`import face from "../../assets/<file>.woff2"` names
 * its family), and name that family first in `systemFont` or `defaultMonoFont`. Nothing else has
 * to change, except the frame a widget is drawn in (`pages/chat/widgets/widget.tsx`): it is a
 * document of its own and cannot load a font itself. Nothing sends it the faces, so a widget is
 * drawn in the system's fonts.
 */

/** The system's own face for Latin, by what it is called where it exists. */
const systemSans =
  '-apple-system, "SF Pro Text", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

/** The system's monospace faces, by what they are called where one exists. */
const systemMono =
  'ui-monospace, "Cascadia Mono", "SF Mono", Menlo, Consolas, "Liberation Mono", "DejaVu Sans Mono", monospace';

/**
 * What a system draws Chinese with when the face before it has none: a face on each system
 * (macOS, Windows, then the ones Linux distributions install), and the system's own last.
 */
const systemCjk =
  '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", "Source Han Sans SC", sans-serif';

/** The stack behind what people read: the shipped face, the system's (`systemSans`), then
 * `systemCjk`. */
export const systemFont = `${geist}, ${systemSans}, ${systemCjk}`;

const defaultFont = systemFont;

/** The stack behind what machines name, where nothing was chosen in Appearance: the shipped
 * monospace face, the system's (`systemMono`), then `systemCjk`. */
export const monospaceFont = `${jetbrains}, ${systemMono}, ${systemCjk}`;

const defaultMonoFont = monospaceFont;

export const Fonts = context<() => { interface: string; mono: string }>(() => ({
  interface: "",
  mono: "",
}));

export function fontFamily(family: string, fallback = defaultFont) {
  if (!family.trim()) return fallback;
  return `${JSON.stringify(family.trim())}, ${fallback}`;
}

/** A monospace surface's stack: the monospace font chosen in Appearance, then, for an empty
 * setting, `monospaceFont`. It does not follow the interface font: what is set in monospace is
 * so for its width, and the interface font may not have one. */
export function monoFontFamily(fonts: { mono: string }) {
  return fontFamily(fonts.mono, defaultMonoFont);
}

export type Layout = "desktop" | "tablet" | "phone";

/** The layout the app is drawn in, for what follows it everywhere (the type scale). */
export const Screen = context<() => Layout>(() => "desktop");

/**
 * How tightly the part of the app around is drawn (tokens.ts `densities`): `regular` unless a
 * part says `compact` at its root. `Label`, `Button`, `Icon`, `AgentFace` and the editors take
 * their defaults from it.
 * @public
 */
export const Density = context<() => DensityName>(() => "regular");

/** The defaults of the density around, inside a reactive scope: `const d = densityDefaults();`
 * then `props.size ?? d().icon`. */
export function densityDefaults() {
  const density = Density();
  return () => densities[density()];
}

/** A role of text. Text takes one of these, never a number: each role's size
 * and line height per layout are set once, in `typeScale`. */
export type TextVariant =
  | "caption"
  | "small"
  | "body"
  | "subtitle"
  | "title"
  | "display";

/** `line` is the line height of interface text (labels, rows, buttons);
 * `prose` the roomier one of running text (Markdown: messages, descriptions). */
export interface TextFace {
  size: number;
  line: number;
  prose: number;
}

const face = (size: number, line: number, prose: number): TextFace => ({
  size,
  line,
  prose,
});

/**
 * The type scale. Each step is readable as a step from the one before it: a caption is a step
 * under a row's text, a title two over it. Running text in Chinese has the roomier `prose` line
 * (1.7), Hanzi needing more than the 1.4 that suits Latin. Phones read one step larger in the
 * two smallest roles.
 * - caption: times, counts, badges, metadata
 * - small: list rows, buttons, secondary text, help
 * - body: running text, inputs
 * - subtitle: section and dialog titles, Markdown headings
 * - title: page and detail titles
 * - display: only the connection page's and empty states' artwork */
const typeScale: Record<TextVariant, Record<Layout, TextFace>> = {
  caption: {
    desktop: face(12, 16, 18),
    tablet: face(12, 16, 18),
    phone: face(12, 16, 18),
  },
  small: {
    desktop: face(13, 18, 22),
    tablet: face(13, 18, 22),
    phone: face(14, 20, 24),
  },
  body: {
    desktop: face(14, 20, 24),
    tablet: face(14, 20, 24),
    phone: face(15, 22, 26),
  },
  subtitle: {
    desktop: face(16, 24, 26),
    tablet: face(16, 24, 26),
    phone: face(16, 24, 26),
  },
  title: {
    desktop: face(20, 28, 30),
    tablet: face(20, 28, 30),
    phone: face(20, 28, 30),
  },
  display: {
    desktop: face(30, 36, 36),
    tablet: face(30, 36, 36),
    phone: face(30, 36, 36),
  },
};

/** Whether the part of the app around is compact, inside a reactive scope, for a component whose
 * regular look is not the regular defaults (a 28px control): `const compact = inCompact();`. */
export function inCompact() {
  const density = Density();
  return () => density() === "compact";
}

/** The type scale in the current layout: `const type = textFaces();` then
 * `fontSize: type("small").size`, inside a reactive scope. */
export function textFaces() {
  const layout = Screen();
  return (variant: TextVariant): TextFace => typeScale[variant][layout()];
}

/** `{ fontSize, lineHeight }` of a role, for a style that is not a `Label`
 * (a text input, a TextView's styles). */
export function textStyle(face: TextFace, leading: "line" | "prose" = "line") {
  return { fontSize: face.size, lineHeight: face[leading] };
}

/** The text style of a grouped `Select`'s group header. NSH draws its own text there, so without
 * the style it falls back to the platform default font; this gives a group title the client's
 * interface font and a section label's colour and size (`Label variant="caption" tone="muted"`).
 * Shared by `LayoutSelect` and `ModelSelect` so every grouped select inherits it. */
export function groupHeaderStyle(
  face: TextFace,
  fonts: { interface: string; mono: string },
  c: typeof light,
): TextStyle {
  return {
    fontFamily: fontFamily(fonts.interface),
    color: c.muted,
    fontSize: face.size,
    lineHeight: face.line,
  };
}
