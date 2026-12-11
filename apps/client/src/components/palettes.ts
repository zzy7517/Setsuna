import type { ThemeColors } from "@eta/client-contracts/themes";
import type { SetPaletteId } from "./built-in-palettes";
import type { light } from "./theme";
import { builtInPalettes } from "./built-in-palettes";
import { localTheme } from "./local-themes";

/**
 * The palettes that ship, in the order Appearance offers them; the user's own come after. The
 * app's own (`default`) and the greys (`mono`) are the tables of `theme.ts`; each of the rest is
 * a `ThemeColors` pair (`built-in-palettes.ts`) drawn whole by `ofSet`.
 */
export const paletteIds = [
  "default",
  "mono",
  "ironfire",
  "limewash",
  "dusk",
  "linear",
  "vercel",
  "stripe",
  "notion",
  "apple",
  "teenage-engineering",
  "raycast",
  "nothing",
  "arc",
  "braun",
] as const;
export type BuiltInPaletteId = (typeof paletteIds)[number];
/** A theme of the user's own (`./local-themes`), as Appearance names it. */
export type LocalPaletteId = `local:${string}`;
export type PaletteId = BuiltInPaletteId | LocalPaletteId;

type Colors = typeof light;

/** `color` over `base` at `amount` (0..1), as #rrggbb. */
function mix(color: string, base: string, amount: number) {
  const channel = (hex: string, at: number) =>
    Number.parseInt(hex.slice(at, at + 2), 16);
  return `#${[1, 3, 5]
    .map((at) =>
      Math.round(channel(color, at) * amount + channel(base, at) * (1 - amount))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

/**
 * A `ThemeColors` set as the whole palette the client draws with: each role of the client's
 * table taken from the role of the same meaning, and a fill mixed into the set's own base. The
 * set's `mauve` is its brand; the primary button is one of the three places the brand shows, so
 * it is the primary button's ground too.
 */
function colors(
  f: ThemeColors,
  scrims: Pick<Colors, "scrim" | "sheetScrim">,
): Colors {
  const fill = (color: string) => mix(color, f.base, 0.15);
  const selected = f.surface0;
  return {
    canvas: f.base,
    surface: f.mantle,
    selected,
    ink: f.text,
    muted: f.subtext0,
    mutedInk: f.subtext1,
    faint: f.overlay1,
    border: f.surface0,
    strong: f.surface2,
    brand: f.mauve,
    button: f.mauve,
    buttonInk: f.base,
    blue: f.blue,
    blueFill: fill(f.blue),
    green: f.green,
    greenFill: fill(f.green),
    // What was amber: the warning that reads (a status, a line of text) is yellow; its ink and the
    // warning bar's line stay peach.
    warning: f.yellow,
    warningInk: f.peach,
    warningFill: fill(f.yellow),
    warningLine: `${f.peach}66`,
    red: f.red,
    redFill: fill(f.red),
    ring: f.overlay2,
    selectedSoft: `${selected}80`,
    overlay: `${f.text}08`,
    ...scrims,
    highlight: mix(f.yellow, f.base, 0.35),
  };
}

function scrimsOf(t: ThemeColors, mode: "light" | "dark") {
  return mode === "light"
    ? { scrim: "#0000001e", sheetScrim: `${t.text}29` }
    : { scrim: "#00000048", sheetScrim: `${t.base}99` };
}

/** A `ThemeColors` set drawn as the palette of `mode`: what a theme of the user's own is. */
export function ofSet(t: ThemeColors, mode: "light" | "dark"): Colors {
  return colors(t, scrimsOf(t, mode));
}

/**
 * A built-in palette that is a `ThemeColors` pair (`built-in-palettes.ts`): its set for `mode`,
 * drawn whole, as a theme of the user's own is.
 */
export function setPalette(id: SetPaletteId, mode: "light" | "dark"): Colors {
  return ofSet(builtInPalettes[id][mode], mode);
}

/**
 * A theme of the user's own as a palette: the set it has for `mode`, or its other set (a theme
 * with one set draws both modes with it). Undefined for a theme not known here, as one still
 * loading from the device: the caller draws a built-in palette until it is.
 */
export function localPalette(
  id: LocalPaletteId,
  mode: "light" | "dark",
): Colors | undefined {
  const theme = localTheme(id);
  const set =
    theme &&
    (mode === "dark"
      ? (theme.dark ?? theme.light)
      : (theme.light ?? theme.dark));
  return set ? ofSet(set, mode) : undefined;
}
