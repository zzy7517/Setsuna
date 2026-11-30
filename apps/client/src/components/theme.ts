import type { TextStyle, ViewStyle } from "nsh";
import type { Flavor, PaletteId } from "./palettes";
import type { DensityName } from "./tokens";
import { context } from "nsh";
import jetbrains from "../../assets/JetBrainsMono-Regular.woff2";
import { catppuccin, shared } from "./palettes";
import { densities, focus } from "./tokens";
// One family, two faces: an imported font registers under the family name and the weight
// inside its file, so this adds Bold (700) to the Regular above, and a `fontWeight` of 600
// draws Bold instead of a bold the platform synthesizes.
import "../../assets/JetBrainsMono-Bold.woff2";

export const light = {
  canvas: "#ffffff",
  surface: "#f3f3f4",
  selected: "#ebebee",
  /** The line of a focused or chosen thing: the box being typed in, the selected chip. Never a
   * resting line (that is `border`). */
  ink: "#09090b",
  muted: "#71717a",
  mutedInk: "#3f3f46",
  faint: "#a1a1aa",
  /** The resting line of a container: a box, a row, a chip. One line round the surfaces of a group,
   * so they read as one column and not as unrelated boxes. */
  border: "#e4e4e7",
  /** The line of a hovered container, or of a small control (a checkbox square, an icon button).
   * Never a resting container's line: one step darker at rest makes that box the odd one out of
   * its group. */
  strong: "#d4d4d8",
  button: "#18181b",
  buttonInk: "#ffffff",
  blue: "#006cb5",
  blueFill: "#e0eff8",
  green: "#008035",
  greenFill: "#e8f2eb",
  /** The design's state-warning: a warning's border, mark or line of text. */
  warning: "#a46700",
  /** The design's state-warning-ink: text on or beside a warning. */
  warningInk: "#955a00",
  /** The ground of a warning (a status chip, a draft that lost its connection). */
  warningFill: "#f7efdf",
  /** The border of a warning bar (state-warning at 40%). */
  warningLine: "#c3700066",
  red: "#c61623",
  redFill: "#fce9eb",
  /** The design's --color-ring: the keyboard focus ring. */
  ring: "#9f9fa9",
  /** A row's ground between `canvas` and `selected`: hovered or pressed in a list. */
  selectedSoft: "#ebebee80",
  /** The design's --color-overlay: the foreground at 3%, a faint wash over a part. */
  overlay: "#09090b08",
  /** The scrim of a desktop dialog (12%). */
  scrim: "#0000001e",
  /** The foreground at 16%: the scrim of phone sheets, tablet drawers and
   * tablet dialogs. Desktop dialogs use `scrim`. */
  sheetScrim: "#11111129",
  /** The design's --color-highlight: what a search matched, marked. */
  highlight: "#fae8a2",
};

const dark: typeof light = {
  canvas: "#111113",
  surface: "#0c0c0e",
  selected: "#26262a",
  ink: "#fafafa",
  muted: "#a1a1aa",
  mutedInk: "#d4d4d8",
  faint: "#71717b",
  border: "#ffffff0f",
  strong: "#3f3f46",
  button: "#fafafa",
  buttonInk: "#18181b",
  blue: "#65b7f0",
  blueFill: "#132a3b",
  green: "#52bb81",
  greenFill: "#16291e",
  warning: "#e0aa53",
  warningInk: "#de9300",
  warningFill: "#302618",
  warningLine: "#de930066",
  red: "#ff6874",
  redFill: "#3a1d21",
  ring: "#71717b",
  selectedSoft: "#26262a80",
  overlay: "#fafafa08",
  scrim: "#00000048",
  sheetScrim: "#0a0a0a99",
  highlight: "#635418",
};

export const Palette = context<() => typeof light>(() => light);

/** The colors of `mode` in a palette: `default` is the app's own; Catppuccin is Latte in light and
 * the chosen `flavor` in dark; the other palettes have one light and one dark. */
export const palette = (
  mode: "light" | "dark",
  paletteId: PaletteId = "default",
  flavor: Flavor = "mocha",
) =>
  paletteId === "catppuccin"
    ? mode === "dark"
      ? catppuccin.dark[flavor]
      : catppuccin.light
    : paletteId === "default"
      ? mode === "dark"
        ? dark
        : light
      : shared[paletteId][mode];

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
 * What the app is drawn in.
 *
 * The app ships JetBrains Mono, two faces of it: Regular and Bold, 187 KB together, under the
 * SIL Open Font License (VENDORED.md). It is a monospace face, for interface text and for
 * monospace surfaces alike, as eta's face was for eta. eta's own is not here: 19 MB, and its
 * Chinese side is under a notice that does not let this repository redistribute it.
 *
 * It has Latin, Greek and Cyrillic, arrows, box-drawing and the other signs of a terminal
 * (1,363 codepoints). It has no Chinese, no Chinese punctuation and no emoji: a glyph it lacks
 * comes from the system, one at a time, from the system's monospace faces next, then from what
 * the system draws Chinese with. So Latin is the same on every machine, and Chinese is each
 * system's.
 *
 * Its code ligatures (`calt`) are on: `=>`, `!=`, `>=` and `->` are each drawn as one glyph.
 * nsh has no setting to turn them off.
 *
 * To ship another face: put a font file that may be redistributed (with its licence) under
 * `assets/`, import it above as these are (`import face from "../../assets/<file>.woff2"` names
 * its family), and name that family first in `systemFont`. Nothing else has to change, except
 * the frame a widget is drawn in (`pages/chat/widgets/widget.tsx`): it is a document of its own
 * and cannot load a font itself. Nothing sends it the face, so a widget is drawn in the system's
 * fonts.
 */

/** The system's monospace faces, by what they are called where one exists. */
const systemMono =
  'ui-monospace, "Cascadia Mono", "SF Mono", Menlo, Consolas, "Liberation Mono", "DejaVu Sans Mono", monospace';

/**
 * What a system draws Chinese with when the face before it has none: a face on each system
 * (macOS, Windows, then the ones Linux distributions install), and the system's own last.
 */
const systemCjk =
  '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", "Source Han Sans SC", sans-serif';

/** The stack behind every text: the shipped face, then the system's (`systemMono`, `systemCjk`). */
export const systemFont = `${jetbrains}, ${systemMono}, ${systemCjk}`;

const defaultFont = systemFont;

/** The fallback of every monospace surface: the same stack, as monospace as the interface is. */
const defaultMonoFont = systemFont;

export const Fonts = context<() => { interface: string; mono: string }>(() => ({
  interface: "",
  mono: "",
}));

export function fontFamily(family: string, fallback = defaultFont) {
  if (!family.trim()) return fallback;
  return `${JSON.stringify(family.trim())}, ${fallback}`;
}

/** A monospace surface's stack: the monospace font chosen in Appearance, then the interface font
 * (an empty monospace setting follows it, as Settings says and as the web app does), then
 * `defaultMonoFont`. */
export function monoFontFamily(fonts: { interface: string; mono: string }) {
  return fontFamily(fonts.mono, fontFamily(fonts.interface, defaultMonoFont));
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

/** The type scale. Phones read one step larger in the three smallest roles.
 * - caption: times, counts, badges, metadata
 * - small: list rows, secondary text, help
 * - body: running text, buttons, inputs
 * - subtitle: section and dialog titles, Markdown headings
 * - title: page and detail titles
 * - display: only the connection page's and empty states' artwork */
const typeScale: Record<TextVariant, Record<Layout, TextFace>> = {
  caption: {
    desktop: face(11, 15, 17),
    tablet: face(11, 15, 17),
    phone: face(12, 16, 17),
  },
  small: {
    desktop: face(13, 18, 20),
    tablet: face(13, 18, 20),
    phone: face(14, 19, 21),
  },
  body: {
    desktop: face(14, 20, 22),
    tablet: face(14, 20, 22),
    phone: face(15, 21, 22),
  },
  subtitle: {
    desktop: face(16, 24, 26),
    tablet: face(16, 24, 26),
    phone: face(16, 24, 26),
  },
  title: {
    desktop: face(18, 26, 28),
    tablet: face(18, 26, 28),
    phone: face(18, 26, 28),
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
