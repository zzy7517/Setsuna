import type { ThemeColors } from "@eta/client-contracts/themes";

/**
 * The built-in palettes that are a `ThemeColors` pair, light and dark, each drawn whole by
 * `ofSet` (`palettes.ts`): three taken from Alex Cristache's #MindfulPalettes and ten from
 * 左子祯's field guide to tech products' design languages (docs/DESIGN.md §17). They are
 * candidates to choose between in Appearance. What they hold is exactly what the file of a theme
 * of the user's own may hold.
 *
 * The source's own colours stand where they read: the page, the shell, the text, the brand, and
 * the states the source has. What the source does not have is mixed from its own text and page
 * (the secondary text), or chosen in the hue the state keeps everywhere (DESIGN §9: blue is
 * running, green done, amber to look at, red danger). A colour of the source that cannot read
 * where the palette puts it is moved in lightness, and no further than to pass; the colour it
 * came from is named beside it. `test/palettes.test.tsx` holds every set to the same contrast.
 *
 * `mauve` is the brand: the ground of the primary button and of an unread count, and the edge of
 * the sidebar's chosen row (DESIGN §3). The ink on that ground is the page's own colour
 * (`ofSet`'s `buttonInk`), so a brand is dark on a light page and light on a dark one: that is
 * why a mid-tone accent of a source is darkened in its light set and lightened in its dark one.
 *
 * `teal`, `sapphire`, `lavender` and `pink` are what a theme file names and the client draws
 * nothing with. Each is the twin of the state (or the brand) it is nearest, unless the source
 * has one of its own.
 */
export interface PaletteSet {
  light: ThemeColors;
  dark: ThemeColors;
}

/**
 * 铁火 ironfire. Alex Cristache, #MindfulPalettes no. 96: #F3F4F5 #DBE0E1 #FF9408 #CA3F16
 * #95122C #100C08 (https://x.com/AlexCristache/status/1870824109044560065).
 *
 * Dark first: the page is the near-black, the shell a step under it, the text the off-white, the
 * brand the orange. The wine is the danger, lightened to read on black (#95122C is 2.2:1 there).
 * Light: page #F3F4F5, shell #DBE0E1, text #100C08, brand #CA3F16 and danger #95122C as they
 * are. Blue and green are not in the source: cool, to stand off its fire. The warning is a pale
 * gold in the dark (the orange is the brand's) and a dark amber in the light.
 */
const ironfire: PaletteSet = {
  light: {
    base: "#f3f4f5",
    mantle: "#dbe0e1",
    surface0: "#cfd6d8",
    surface2: "#b8c1c4",
    overlay1: "#797777",
    overlay2: "#575655",
    subtext0: "#575655",
    subtext1: "#34312e",
    text: "#100c08",
    red: "#95122c",
    peach: "#8f5408",
    yellow: "#985e0b",
    green: "#2f7050",
    teal: "#2f7050",
    sapphire: "#2b6a99",
    blue: "#2b6a99",
    mauve: "#ca3f16",
    lavender: "#ca3f16",
    pink: "#95122c",
  },
  dark: {
    base: "#100c08",
    mantle: "#080503",
    surface0: "#2a211c",
    surface2: "#41342c",
    overlay1: "#6f6d69",
    overlay2: "#92908f",
    subtext0: "#92908f",
    subtext1: "#c2c2c2",
    text: "#f3f4f5",
    red: "#d9607b",
    peach: "#e8b273",
    yellow: "#f2ce6b",
    green: "#86c79c",
    teal: "#6fb8a8",
    sapphire: "#5e8fc0",
    blue: "#7fb8e8",
    mauve: "#ff9408",
    lavender: "#b79cc8",
    pink: "#d9607b",
  },
};

/**
 * 石灰 limewash. Alex Cristache, #MindfulPalettes no. 81: Fluffball #F9F7F6, Lime White
 * #E9E4DF, Melon Red #F69268, Blueprint #35637C, Regal Blue #203F58, The Count's Black #102030
 * (https://x.com/AlexCristache/status/1798384176435208443).
 *
 * Light first: page #F9F7F6, shell #E9E4DF, text #102030, Regal Blue the stronger secondary
 * text, Blueprint the brand. Dark: page #102030, shell #203F58, text #F9F7F6. The melon is for
 * what asks to be looked at: the warning, as it is in the dark (7.3:1) and darkened to a
 * terracotta in the light (#F69268 is 1.9:1 on Fluffball). The brand takes the page's own colour
 * for its ink, so in the dark Blueprint is lightened to #4C8FB2 for the button and to #68A1BF
 * that the chosen row's edge stands off its steel-blue ground. Running is an azure in the light
 * and a cyan in the dark, to stand off the blue brand. Green and red are not in the source.
 */
const limewash: PaletteSet = {
  light: {
    base: "#f9f7f6",
    mantle: "#e9e4df",
    surface0: "#dfd8d1",
    surface2: "#cbc2b9",
    overlay1: "#6c7c8a",
    overlay2: "#4f5b66",
    subtext0: "#4f5b66",
    subtext1: "#203f58",
    text: "#102030",
    red: "#a8324b",
    peach: "#96502e",
    yellow: "#a2562f",
    green: "#3d795b",
    teal: "#3d795b",
    sapphire: "#1d6fa5",
    blue: "#1d6fa5",
    mauve: "#35637c",
    lavender: "#35637c",
    pink: "#a8324b",
  },
  dark: {
    base: "#102030",
    mantle: "#203f58",
    surface0: "#2b4d6b",
    surface2: "#3f6483",
    overlay1: "#8d99a3",
    overlay2: "#bec2c5",
    subtext0: "#bec2c5",
    subtext1: "#dcdcdd",
    text: "#f9f7f6",
    red: "#e4708f",
    peach: "#f3b39c",
    yellow: "#f69268",
    green: "#8fcfae",
    teal: "#7fc4c4",
    sapphire: "#7fa8cc",
    blue: "#74cfe8",
    mauve: "#68a1bf",
    lavender: "#a9a3d6",
    pink: "#e4708f",
  },
};

/**
 * 暮 dusk. Alex Cristache, #MindfulPalettes no. 46: #F5EAE3 #DFB1B6 #CD899E #A6427C #234272
 * #101E42 (https://x.com/AlexCristache/status/1872281215106945199).
 *
 * Dark: the navy is the page, the cream the text, the rose #CD899E the brand, the steel blue
 * #234272 the chosen row and the resting line. The plum #A6427C is the danger, lightened to
 * #CF74B0 to read on the navy (2.9:1 as it is). Light: the cream is the page, the navy the text,
 * the pink #DFB1B6 the shell, the plum the brand; so the danger is a crimson of its family.
 * Periwinkle is running, mint done, gold and peach the warning.
 */
const dusk: PaletteSet = {
  light: {
    base: "#f5eae3",
    mantle: "#dfb1b6",
    surface0: "#ebcdd0",
    surface2: "#d8afb5",
    overlay1: "#68656c",
    overlay2: "#454650",
    subtext0: "#454650",
    subtext1: "#263252",
    text: "#101e42",
    red: "#b3263d",
    peach: "#93573b",
    yellow: "#8e5c16",
    green: "#2f6b52",
    teal: "#2f6b52",
    sapphire: "#234272",
    blue: "#234272",
    mauve: "#a6427c",
    lavender: "#a6427c",
    pink: "#8d5667",
  },
  dark: {
    base: "#101e42",
    mantle: "#0b1531",
    surface0: "#234272",
    surface2: "#38568c",
    overlay1: "#868da5",
    overlay2: "#b4b5be",
    subtext0: "#b4b5be",
    subtext1: "#d7cfce",
    text: "#f5eae3",
    red: "#cf74b0",
    peach: "#ebad8a",
    yellow: "#edc26a",
    green: "#93d0b2",
    teal: "#86c8c0",
    sapphire: "#7f97da",
    blue: "#93a8e8",
    mauve: "#cd899e",
    lavender: "#b7a6e6",
    pink: "#cd899e",
  },
};

/**
 * The ten design languages, in the order of the post: 左子祯, 「让你的 AI 获得 10x 设计感提升」
 * (https://x.com/zuozizhen/status/2131005911628222486). Each card gives four colours (a
 * background, a card, a border, an accent) and one line of what the style is; the page and the
 * shell are the card's two grounds (the lighter one the page), the border is the chosen row and
 * the resting line, the accent the brand. Everything else is the product's own where it is
 * known, and chosen in its spirit where it is not: the source gives one mode, so the other set
 * of each pair is drawn here.
 */

/**
 * 01 Linear, 精密暗黑派: #08090A #141517 #26272B, accent #5E6AD2. Dark: the card #141517 is the
 * chosen row, the border #26272B the strong line; the indigo is lightened to #6671D4 for the
 * button's dark ink (#5E6AD2 is 4.3:1 on #08090A). Light: a white page on Linear's #F7F8F8
 * panel grey, the indigo as it is. The states are Linear's own in the dark.
 */
const linear: PaletteSet = {
  light: {
    base: "#ffffff",
    mantle: "#f7f8f8",
    surface0: "#ecedef",
    surface2: "#e0e1e4",
    overlay1: "#87878b",
    overlay2: "#656669",
    subtext0: "#656669",
    subtext1: "#46484d",
    text: "#282a30",
    red: "#c9372c",
    peach: "#9b671c",
    yellow: "#8e6d11",
    green: "#2c814e",
    teal: "#2c814e",
    sapphire: "#2872cb",
    blue: "#2872cb",
    mauve: "#5e6ad2",
    lavender: "#5e6ad2",
    pink: "#c9372c",
  },
  dark: {
    base: "#08090a",
    mantle: "#030405",
    surface0: "#141517",
    surface2: "#26272b",
    overlay1: "#646565",
    overlay2: "#848585",
    subtext0: "#848585",
    subtext1: "#bebfbf",
    text: "#f7f8f8",
    red: "#eb5757",
    peach: "#e8b86d",
    yellow: "#f2c94c",
    green: "#4cb782",
    teal: "#4cb782",
    sapphire: "#4ea7ff",
    blue: "#4ea7ff",
    mauve: "#6671d4",
    lavender: "#6671d4",
    pink: "#eb5757",
  },
};

/**
 * 02 Vercel, 极致黑白派: #000000 #0A0A0A #262626, accent #FFFFFF. Dark: pure black page, the
 * panel #0A0A0A the shell, the border #262626 the chosen row, white the brand. Light: white and
 * black the other way round, on Vercel's #FAFAFA and #EAEAEA. The states are Vercel's own: blue
 * #0070F3, green #3FB950, amber #F5A623, red #EE0000. It is close to `mono`, by nature: the two
 * differ in that Vercel's page is pure black and pure white.
 */
const vercel: PaletteSet = {
  light: {
    base: "#ffffff",
    mantle: "#fafafa",
    surface0: "#eaeaea",
    surface2: "#cccccc",
    overlay1: "#868686",
    overlay2: "#646464",
    subtext0: "#646464",
    subtext1: "#323232",
    text: "#000000",
    red: "#e50303",
    peach: "#8a5800",
    yellow: "#9c6500",
    green: "#297a3a",
    teal: "#297a3a",
    sapphire: "#0070f3",
    blue: "#0070f3",
    mauve: "#000000",
    lavender: "#000000",
    pink: "#e50303",
  },
  dark: {
    base: "#000000",
    mantle: "#0a0a0a",
    surface0: "#262626",
    surface2: "#404040",
    overlay1: "#707070",
    overlay2: "#939393",
    subtext0: "#939393",
    subtext1: "#c9c9c9",
    text: "#ffffff",
    red: "#ee0000",
    peach: "#e0901a",
    yellow: "#f5a623",
    green: "#3fb950",
    teal: "#3fb950",
    sapphire: "#0070f3",
    blue: "#0070f3",
    mauve: "#ffffff",
    lavender: "#ffffff",
    pink: "#ee0000",
  },
};

/**
 * 03 Stripe, 金融精密派: #F6F9FC #FFFFFF #E3E8EE, accent #635BFF. Light: the card's white is the
 * page, the ground #F6F9FC the shell, the border the chosen row, the text Stripe's navy #0A2540,
 * the blurple the brand. Dark: the navy is the page and #F6F9FC the text; the blurple is
 * lightened to #837CFF for the button's dark ink. Blue #0570DE, green #3ECF8E and the crimson
 * #CD3D64 are Stripe's.
 */
const stripe: PaletteSet = {
  light: {
    base: "#ffffff",
    mantle: "#f6f9fc",
    surface0: "#e3e8ee",
    surface2: "#cdd7e0",
    overlay1: "#788695",
    overlay2: "#586471",
    subtext0: "#586471",
    subtext1: "#2e455c",
    text: "#0a2540",
    red: "#cd3d64",
    peach: "#8a5a00",
    yellow: "#9a6700",
    green: "#228403",
    teal: "#228403",
    sapphire: "#056fdc",
    blue: "#056fdc",
    mauve: "#635bff",
    lavender: "#635bff",
    pink: "#cd3d64",
  },
  dark: {
    base: "#0a2540",
    mantle: "#051a30",
    surface0: "#16395e",
    surface2: "#27527d",
    overlay1: "#6b849b",
    overlay2: "#9da9b4",
    subtext0: "#9da9b4",
    subtext1: "#c9d1d8",
    text: "#f6f9fc",
    red: "#f0759f",
    peach: "#f0a870",
    yellow: "#ffc862",
    green: "#3ecf8e",
    teal: "#3ecf8e",
    sapphire: "#6cb2ff",
    blue: "#6cb2ff",
    mauve: "#837cff",
    lavender: "#837cff",
    pink: "#f0759f",
  },
};

/**
 * 04 Notion, 温润文档派: #FFFFFF #F7F6F3 #E9E9E6, accent #2383E2; the text is the warm ink
 * #37352F of the card's own line. Light: white page, warm grey shell, the border the chosen row.
 * The cobalt is darkened to #1B76D0 for the button's white ink (#2383E2 is 3.9:1 with it).
 * Dark: Notion's #191919, the cobalt as it is (4.5:1 with the dark ink). Running is Notion's
 * denim blue, done its teal-green #0F7B6C, the warning its orange and yellow.
 */
const notion: PaletteSet = {
  light: {
    base: "#ffffff",
    mantle: "#f7f6f3",
    surface0: "#e9e9e6",
    surface2: "#d5d3cc",
    overlay1: "#868583",
    overlay2: "#646360",
    subtext0: "#646360",
    subtext1: "#4e4c47",
    text: "#37352f",
    red: "#d63232",
    peach: "#a96016",
    yellow: "#896e13",
    green: "#0f7b6c",
    teal: "#0f7b6c",
    sapphire: "#2f5e8c",
    blue: "#2f5e8c",
    mauve: "#1b76d0",
    lavender: "#1b76d0",
    pink: "#d63232",
  },
  dark: {
    base: "#191919",
    mantle: "#111111",
    surface0: "#2f2f2f",
    surface2: "#3f3f3f",
    overlay1: "#797877",
    overlay2: "#9d9d9b",
    subtext0: "#9d9d9b",
    subtext1: "#c5c4c2",
    text: "#edece9",
    red: "#e5584f",
    peach: "#e08a4a",
    yellow: "#e2b53a",
    green: "#4fb3a3",
    teal: "#4fb3a3",
    sapphire: "#8cc7f0",
    blue: "#8cc7f0",
    mauve: "#2383e2",
    lavender: "#2383e2",
    pink: "#e5584f",
  },
};

/**
 * 05 Apple, 光感留白派: #F5F5F7 #FFFFFF #E5E5EA, accent #0071E3. Light: white page, gallery grey
 * shell, the border the chosen row, the text #1D1D1F. Dark: black page, #1C1C1E shell, #2C2C2E
 * the chosen row, #F5F5F7 the text, and #0A84FF the brand, Apple's own blue for the dark (the
 * light one is 4.5:1 short of the dark ink). The states are Apple's system colours; running is
 * their teal and cyan, since the blue is the brand.
 */
const apple: PaletteSet = {
  light: {
    base: "#ffffff",
    mantle: "#f5f5f7",
    surface0: "#e5e5ea",
    surface2: "#d2d2d7",
    overlay1: "#828284",
    overlay2: "#616162",
    subtext0: "#616162",
    subtext1: "#3f3f41",
    text: "#1d1d1f",
    red: "#d70015",
    peach: "#b54708",
    yellow: "#c93400",
    green: "#24813b",
    teal: "#24813b",
    sapphire: "#0e7c86",
    blue: "#0e7c86",
    mauve: "#0071e3",
    lavender: "#0071e3",
    pink: "#d70015",
  },
  dark: {
    base: "#000000",
    mantle: "#1c1c1e",
    surface0: "#2c2c2e",
    surface2: "#3a3a3c",
    overlay1: "#757575",
    overlay2: "#9a9a9b",
    subtext0: "#9a9a9b",
    subtext1: "#c8c8c9",
    text: "#f5f5f7",
    red: "#ff453a",
    peach: "#e88a3a",
    yellow: "#ff9f0a",
    green: "#30d158",
    teal: "#30d158",
    sapphire: "#40c8e0",
    blue: "#40c8e0",
    mauve: "#0a84ff",
    lavender: "#0a84ff",
    pink: "#ff453a",
  },
};

/**
 * 06 teenage engineering, 工业硬件派: #ECECE8 #DFDFD9 #B5B5AC, accent #FF4F00. Light: the anode
 * grey-white is the page, the aluminium #DFDFD9 the shell, the border #B5B5AC the strong line;
 * the orange-red is darkened to #BF3B00 for the button's light ink. Dark: an OLED black page on
 * a #141414 shell, #ECECE8 the text, #FF4F00 as it is.
 */
const teenageEngineering: PaletteSet = {
  light: {
    base: "#ecece8",
    mantle: "#dfdfd9",
    surface0: "#d3d3cb",
    surface2: "#b5b5ac",
    overlay1: "#767672",
    overlay2: "#555554",
    subtext0: "#555554",
    subtext1: "#353533",
    text: "#141413",
    red: "#c22036",
    peach: "#9d521a",
    yellow: "#816102",
    green: "#397242",
    teal: "#397242",
    sapphire: "#2b5fa8",
    blue: "#2b5fa8",
    mauve: "#bf3b00",
    lavender: "#bf3b00",
    pink: "#c22036",
  },
  dark: {
    base: "#0a0a0a",
    mantle: "#141414",
    surface0: "#1c1c1c",
    surface2: "#2a2a2a",
    overlay1: "#686866",
    overlay2: "#8a8a88",
    subtext0: "#8a8a88",
    subtext1: "#bbbbb8",
    text: "#ecece8",
    red: "#ff5a5f",
    peach: "#e09050",
    yellow: "#e8c35a",
    green: "#62d9a5",
    teal: "#62d9a5",
    sapphire: "#6ea8fe",
    blue: "#6ea8fe",
    mauve: "#ff4f00",
    lavender: "#ff4f00",
    pink: "#ff5a5f",
  },
};

/**
 * 07 Raycast, 效率毛玻璃派: #111113 #1C1C22 #2E2E38, accent #FF6363. Dark: the page #111113, a
 * shell a step under it, the card #1C1C22 the chosen row, the border #2E2E38 the strong line,
 * the coral as it is. Light: white on #F6F6F7; the coral is darkened to #D53D3D for the button's
 * white ink. The coral is a red, so the danger is a red beside it: a deeper one.
 */
const raycast: PaletteSet = {
  light: {
    base: "#ffffff",
    mantle: "#f6f6f7",
    surface0: "#ededf0",
    surface2: "#d9d9de",
    overlay1: "#888888",
    overlay2: "#666666",
    subtext0: "#666666",
    subtext1: "#404040",
    text: "#1a1a1a",
    red: "#d0263c",
    peach: "#9e651b",
    yellow: "#966a0e",
    green: "#29814f",
    teal: "#29814f",
    sapphire: "#2c74bc",
    blue: "#2c74bc",
    mauve: "#d53d3d",
    lavender: "#d53d3d",
    pink: "#d0263c",
  },
  dark: {
    base: "#111113",
    mantle: "#0a0a0c",
    surface0: "#1c1c22",
    surface2: "#2e2e38",
    overlay1: "#69696d",
    overlay2: "#8a8a8d",
    subtext0: "#8a8a8d",
    subtext1: "#bbbbbf",
    text: "#ececf1",
    red: "#e5484d",
    peach: "#f0a868",
    yellow: "#f5c15c",
    green: "#4ade80",
    teal: "#4ade80",
    sapphire: "#5cc8ff",
    blue: "#5cc8ff",
    mauve: "#ff6363",
    lavender: "#ff6363",
    pink: "#e5484d",
  },
};

/**
 * 08 Nothing, 点阵机械派: #0A0A0A #141414 #2A2A2A, accent #D71921. Dark: matt black page, a
 * black shell, the card #141414 the chosen row, the border #2A2A2A the strong line, white the
 * text; the scarlet is lightened to #E73138 for the button's dark ink (#D71921 is 3.8:1 there).
 * Light: white and near-black, the scarlet as it is. The scarlet is a red too: the danger is a
 * deeper red in the light and a lighter one in the dark.
 */
const nothing: PaletteSet = {
  light: {
    base: "#ffffff",
    mantle: "#f2f2f2",
    surface0: "#e6e6e6",
    surface2: "#bfbfbf",
    overlay1: "#838383",
    overlay2: "#616161",
    subtext0: "#616161",
    subtext1: "#363636",
    text: "#0a0a0a",
    red: "#c8102e",
    peach: "#8a5800",
    yellow: "#996000",
    green: "#298147",
    teal: "#298147",
    sapphire: "#1c6ce9",
    blue: "#1c6ce9",
    mauve: "#d71921",
    lavender: "#d71921",
    pink: "#c8102e",
  },
  dark: {
    base: "#0a0a0a",
    mantle: "#000000",
    surface0: "#141414",
    surface2: "#2a2a2a",
    overlay1: "#666666",
    overlay2: "#858585",
    subtext0: "#858585",
    subtext1: "#c2c2c2",
    text: "#ffffff",
    red: "#ff5a5f",
    peach: "#e09050",
    yellow: "#e8c35a",
    green: "#62d9a5",
    teal: "#62d9a5",
    sapphire: "#6ea8fe",
    blue: "#6ea8fe",
    mauve: "#e73138",
    lavender: "#e73138",
    pink: "#ff5a5f",
  },
};

/**
 * 09 Arc, 情绪色彩派: #EDE8FF #FFFFFF #D8D2F8, accent #4C5BFF. Light: white page, misty lilac
 * shell, the border the chosen row, the indigo as it is. Dark: a violet-black #1A1A2E page on
 * #121222, #EDE8FF the text; the indigo is lightened to #6B77FF for the button's dark ink.
 * Running is an azure in the light and a cyan in the dark, to stand off the indigo brand.
 */
const arc: PaletteSet = {
  light: {
    base: "#ffffff",
    mantle: "#ede8ff",
    surface0: "#d8d2f8",
    surface2: "#c2baf0",
    overlay1: "#777788",
    overlay2: "#575765",
    subtext0: "#575765",
    subtext1: "#393954",
    text: "#1b1b3a",
    red: "#d43439",
    peach: "#9a680d",
    yellow: "#906c12",
    green: "#208054",
    teal: "#208054",
    sapphire: "#0f71d3",
    blue: "#0f71d3",
    mauve: "#4c5bff",
    lavender: "#4c5bff",
    pink: "#d43439",
  },
  dark: {
    base: "#1a1a2e",
    mantle: "#121222",
    surface0: "#2d2d4a",
    surface2: "#45456a",
    overlay1: "#787790",
    overlay2: "#9e9cad",
    subtext0: "#9e9cad",
    subtext1: "#c6c2d8",
    text: "#ede8ff",
    red: "#ff6b81",
    peach: "#f0a868",
    yellow: "#f5c15c",
    green: "#4ade80",
    teal: "#4ade80",
    sapphire: "#40c8e0",
    blue: "#40c8e0",
    mauve: "#6b77ff",
    lavender: "#6b77ff",
    pink: "#ff6b81",
  },
};

/**
 * 10 Swiss & Braun, 功能主义极简: #F4F3EE #EAE8E1 #141413, accent #E60012. The border the card
 * gives is the printed black, so it is the text and the strong line, and the chosen row is a
 * sand between the page and the shell. Light: the signal red is darkened to #DD0011 for the
 * button's ink (#E60012 is 4.3:1 on #F4F3EE). Dark: the printed black is the page and the
 * archive white the text; the red is lightened to #FF0014. The signal red is a red: the danger
 * is a deeper red in the light and a lighter one in the dark.
 */
const braun: PaletteSet = {
  light: {
    base: "#f4f3ee",
    mantle: "#eae8e1",
    surface0: "#dfddd3",
    surface2: "#141413",
    overlay1: "#7f7d77",
    overlay2: "#5c5c5a",
    subtext0: "#5c5c5a",
    subtext1: "#383836",
    text: "#141413",
    red: "#b00016",
    peach: "#8a5a00",
    yellow: "#8d6203",
    green: "#2a793a",
    teal: "#2a793a",
    sapphire: "#0f4cba",
    blue: "#0f4cba",
    mauve: "#dd0011",
    lavender: "#dd0011",
    pink: "#b00016",
  },
  dark: {
    base: "#141413",
    mantle: "#0b0b0b",
    surface0: "#232322",
    surface2: "#3a3a38",
    overlay1: "#6d6d6b",
    overlay2: "#90908d",
    subtext0: "#90908d",
    subtext1: "#c2c1bd",
    text: "#f4f3ee",
    red: "#ff5a5f",
    peach: "#e09050",
    yellow: "#e8c35a",
    green: "#62d9a5",
    teal: "#62d9a5",
    sapphire: "#6ea8fe",
    blue: "#6ea8fe",
    mauve: "#ff0014",
    lavender: "#ff0014",
    pink: "#ff5a5f",
  },
};

const sets = {
  ironfire,
  limewash,
  dusk,
  linear,
  vercel,
  stripe,
  notion,
  apple,
  "teenage-engineering": teenageEngineering,
  raycast,
  nothing,
  arc,
  braun,
} satisfies Record<string, PaletteSet>;

/** Every palette that is a `ThemeColors` pair, by its id. `paletteIds` (`palettes.ts`) names
 * them in the order Appearance offers them; an id there that is not here does not compile. */
export const builtInPalettes = sets;

export type SetPaletteId = keyof typeof sets;
