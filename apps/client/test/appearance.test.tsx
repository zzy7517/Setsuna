import type { ThemeColors } from "@eta/client-contracts/themes";
import { expect, open, test } from "nsh/test";

// Settings › Appearance: the color modes as three windows in the chosen theme's own colors,
// the themes as tiles with the user's own after the built-in ones, a theme with one set saying
// which it draws, and the theme file to copy out.

const fixture = "./fixtures/appearance.tsx";
/** How the device keeps the user's themes. */
const storeKey = "eta.appearance.local-themes.v1";

const set = (fill: string) =>
  Object.fromEntries(
    [
      "base",
      "mantle",
      "surface0",
      "surface2",
      "overlay1",
      "overlay2",
      "subtext0",
      "subtext1",
      "text",
      "red",
      "peach",
      "yellow",
      "green",
      "teal",
      "sapphire",
      "blue",
      "mauve",
      "lavender",
      "pink",
    ].map((role) => [role, fill]),
  ) as unknown as ThemeColors;

const own = [
  {
    id: "local-harbor",
    name: "Harbor",
    light: set("#faf3dd"),
    dark: set("#1f1d2e"),
  },
  { id: "local-day", name: "Day", light: set("#fffaf3") },
];

async function page(
  storage: Record<string, string> = {},
  locale: "en-US" | "zh-CN" = "en-US",
) {
  const app = await open(fixture, {
    width: storage.phone === "1" ? 390 : 1024,
    height: 800,
    locale,
    clock: {},
    storage,
  });
  await app.waitFor("text:Chosen: dark default");
  return app;
}

/** Whether `text` comes after `other` in reading order: a lower row, or the same row to its right. */
function below(
  app: Awaited<ReturnType<typeof page>>,
  text: string,
  other: string,
) {
  const a = app.layout(`text:${text}`);
  const b = app.layout(`text:${other}`);
  if (!a || !b) return false;
  return Math.abs(a.y - b.y) < 2 ? a.x > b.x : a.y > b.y;
}

test("the color modes are three windows, and choosing one tells the app", async () => {
  const app = await page();
  expect(app.shows("label:System")).toBe(true);
  expect(app.shows("label:Light")).toBe(true);
  expect(app.shows("label:Dark")).toBe(true);
  await app.press("label:Light");
  await app.waitFor("text:Chosen: light default");
  await app.press("label:System");
  await app.waitFor("text:Chosen: system default");
});

test("the themes are fifteen tiles in their order, the app's own first, and choosing one tells the app", async () => {
  const app = await page();
  // The two that were here, the three from #MindfulPalettes, the ten of the design-language guide.
  const names = [
    "Snow",
    "Mono",
    "Ironfire",
    "Limewash",
    "Dusk",
    "Linear",
    "Vercel",
    "Stripe",
    "Notion",
    "Apple",
    "Teenage engineering",
    "Raycast",
    "Nothing",
    "Arc",
    "Swiss & Braun",
  ];
  for (const name of names)
    expect([name, app.shows(`label:${name}`)]).toEqual([name, true]);
  for (const gone of ["Catppuccin", "Dracula", "Nord", "Gruvbox", "Rosé Pine"])
    expect(app.shows(`label:${gone}`)).toBe(false);
  // In order: along a row, then the next row under it.
  expect(below(app, "Mono", "Snow")).toBe(true);
  expect(below(app, "Dusk", "Limewash")).toBe(true);
  expect(below(app, "Linear", "Limewash")).toBe(true);
  expect(below(app, "Swiss & Braun", "Arc")).toBe(true);
  expect(below(app, "Swiss & Braun", "Snow")).toBe(true);
  // A name too long for one line is wrapped, not cut: it is two lines tall on a tile.
  const wrapped = app.layout("label:Teenage engineering")!;
  const oneLine = app.layout("label:Notion")!;
  expect([wrapped.height > oneLine.height, wrapped.clipped]).toEqual([
    true,
    false,
  ]);
  for (const [name, id] of [
    ["Dusk", "dusk"],
    ["Teenage engineering", "teenage-engineering"],
    ["Swiss & Braun", "braun"],
  ] as const) {
    await app.press(`label:${name}`);
    await app.waitFor(`text:Chosen: dark ${id}`);
  }
  await app.press("label:Mono");
  await app.waitFor("text:Chosen: dark mono");
  await app.press("label:Snow");
  await app.waitFor("text:Chosen: dark default");
});

test("a theme of the user's own comes after the built-in ones, and is chosen by its id", async () => {
  const app = await page({ [storeKey]: JSON.stringify(own) });
  await app.waitFor("label:Harbor");
  expect(below(app, "Harbor", "Swiss & Braun")).toBe(true);
  expect(below(app, "Day", "Harbor")).toBe(true);
  // A theme with one set says so on its tile, and once chosen, which set the other mode draws.
  expect(app.texts()).toContain("Light only");
  await app.press("label:Harbor");
  await app.waitFor("text:Chosen: dark local:local-harbor");
  expect(app.texts()).not.toContain(
    "This theme has no dark set, so dark mode is drawn with its light set.",
  );
  await app.press("label:Day");
  await app.waitFor("text:Chosen: dark local:local-day");
  expect(app.texts()).toContain(
    "This theme has no dark set, so dark mode is drawn with its light set.",
  );
});

test("removing a theme of the user's own takes it off the list, with a toast to take it back", async () => {
  const app = await page({ [storeKey]: JSON.stringify(own) });
  await app.waitFor("label:Harbor");
  await app.press("label:Harbor");
  await app.waitFor("text:Chosen: dark local:local-harbor");
  // The chosen theme's tile is the first with a Remove button at hand: its own.
  await app.press("label:Harbor >> label:Remove theme");
  await app.waitUntil(() => !app.shows("label:Harbor"));
  // What was chosen went with it: the app's own theme is drawn again.
  await app.waitFor("text:Chosen: dark default");
  expect(app.texts()).toContain("Removed theme “Harbor”");
  await app.press("id:toast >> label:Undo");
  await app.waitFor("label:Harbor");
  expect(
    JSON.parse(app.storage()[storeKey]!).map((t: { name: string }) => t.name),
  ).toEqual(["Day", "Harbor"]);
});

test("the theme file is shown to copy, and the dialog closes", async () => {
  const app = await page();
  await app.press("label:Export theme");
  await app.waitFor("text:Export theme");
  expect(app.texts().some((t) => t.includes('"base": "#fafbfd"'))).toBe(true);
  // The dialog's own close is the way out.
  await app.press("label:Close");
  expect(app.count("text:Export theme")).toBe(1);
});

test("the fonts and the chat's settings are each one card under a title, each line under a name one line", async () => {
  const app = await page();
  expect(app.shows("text:Fonts")).toBe(true);
  expect(app.shows("text:Chat")).toBe(true);
  // The fonts say what they are for, and where they come from; the default is the field's
  // placeholder. The chat's settings say what follows from them.
  for (const line of [
    "A font installed on this computer.",
    "For code, paths and branch names.",
    "In a narrow window, some of these look the same.",
    "Compact shows the file's name; expanded shows the image.",
    "Marks for recent messages at the chat's right edge; click one to jump.",
  ])
    expect(app.texts()).toContain(line);
  // Nothing is said about where a setting is kept, or how it works.
  expect(app.texts().join(" ")).not.toContain("Saved");
  expect(app.texts().join(" ")).not.toContain("hover");
});

test("the page says the same in Chinese, and on a phone", async () => {
  const app = await page({ phone: "1" }, "zh-CN");
  expect(app.shows("label:跟随系统")).toBe(true);
  expect(app.shows("label:浅色")).toBe(true);
  expect(app.shows("label:深色")).toBe(true);
  expect(app.shows("label:雪")).toBe(true);
  expect(app.shows("label:铁火")).toBe(true);
  expect(app.shows("label:石灰")).toBe(true);
  expect(app.shows("label:暮")).toBe(true);
  expect(app.texts()).toContain("主题");
  expect(app.texts()).toContain("导入主题");
  expect(app.texts()).toContain("导出主题");
  expect(app.texts()).toContain("字体");
  expect(app.texts()).toContain("聊天");
  expect(app.texts()).toContain("窗口窄时，几个选项看起来可能一样。");
  await app.press("label:浅色");
  await app.waitFor("text:Chosen: light default");
});
