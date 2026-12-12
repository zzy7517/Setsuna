import type { ThemeColors } from "@eta/client-contracts/themes";

/** The classic windows have dedicated input, button ink and border colors.
 * These overrides belong to the built-ins, not to imported theme files. */
type BuiltInColors = ThemeColors & {
  ui?: { input: string; border: string; buttonInk?: string };
};

type PaletteSet =
  | { light: BuiltInColors; dark?: BuiltInColors }
  | { light?: BuiltInColors; dark: BuiltInColors };

// Luna's warm dialog face and blue selection.
const xp: PaletteSet = {
  light: {
    base: "#ece9d8",
    mantle: "#e4e1cf",
    surface0: "#c8dafa",
    surface2: "#7f9db9",
    overlay1: "#79766b",
    overlay2: "#0054e3",
    subtext0: "#4d4c44",
    subtext1: "#31302a",
    text: "#191811",
    red: "#a52b16",
    peach: "#7f4309",
    yellow: "#805308",
    green: "#24631c",
    teal: "#00635a",
    sapphire: "#15468c",
    blue: "#004ba8",
    mauve: "#0046bb",
    lavender: "#553594",
    pink: "#942e60",
    ui: { input: "#ffffff", border: "#aea995", buttonInk: "#ffffff" },
  },
};

// Classic's neutral button face, navy trim and bevels.
const win98: PaletteSet = {
  light: {
    base: "#c0c0c0",
    mantle: "#c0c0c0",
    surface0: "#dcdcdc",
    surface2: "#808080",
    overlay1: "#646464",
    overlay2: "#000080",
    subtext0: "#3e3e3e",
    subtext1: "#242424",
    text: "#000000",
    red: "#920000",
    peach: "#693800",
    yellow: "#673f00",
    green: "#005522",
    teal: "#005050",
    sapphire: "#003c78",
    blue: "#0000a8",
    mauve: "#000080",
    lavender: "#440080",
    pink: "#800040",
    ui: { input: "#ffffff", border: "#888888", buttonInk: "#ffffff" },
  },
};

export const builtInPalettes: Record<"xp" | "win98", PaletteSet> = {
  xp,
  win98,
};
