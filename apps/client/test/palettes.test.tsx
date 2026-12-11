import { expect, test } from "nsh/test";
import { paletteIds } from "../src/components/palettes";
import { palette } from "../src/components/theme";

const modes = ["light", "dark"] as const;

test("the app ships fifteen palettes: its own, the greys, and thirteen with a brand colour", () => {
  // The order is Appearance's: the two that were here, the three from #MindfulPalettes, then the
  // ten of the design-language guide (docs/DESIGN.md §17).
  expect([...paletteIds]).toEqual([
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
  ]);
});

test("mono is black, white and the greys between them, in both modes", () => {
  // Every surface and line of it has the three channels equal: no hue stands in for a grey.
  const channels = (hex: string) =>
    [1, 3, 5].map((at) => hex.slice(at, at + 2));
  const greys = [
    "canvas",
    "surface",
    "selected",
    "ink",
    "muted",
    "mutedInk",
    "faint",
    "border",
    "strong",
    "button",
    "buttonInk",
    "brand",
    "ring",
  ] as const;
  for (const mode of modes) {
    const c = palette(mode, "mono");
    for (const role of greys) {
      const [r, g, b] = channels(c[role]);
      expect([role, r === g && g === b]).toEqual([role, true]);
    }
  }
});

/** WCAG 2.x's relative luminance of an opaque colour. */
function luminance(hex: string) {
  const channel = (at: number) => {
    const s = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/** WCAG 2.x's contrast ratio of two opaque colours, 1 to 21. */
function contrast(a: string, b: string) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

test("every palette reads, in both modes: its text, its four states and its brand", () => {
  // What docs/DESIGN.md §3 holds a palette to. The brand is held to it where it is drawn: the
  // ground of the primary button and of an unread count with the button's ink on it (the same
  // pair hovered and pressed), and the edge of a chosen row, which has only to be seen.
  const failing: string[] = [];
  for (const id of paletteIds) {
    for (const mode of modes) {
      const c = palette(mode, id);
      const reads = (
        what: string,
        ink: string,
        ground: string,
        least: number,
      ) => {
        const ratio = contrast(ink, ground);
        if (ratio < least)
          failing.push(
            `${id} ${mode}: ${what} is ${ratio.toFixed(2)}:1 (${ink} on ${ground}), under ${least}`,
          );
      };
      reads("the text on the page", c.ink, c.canvas, 7);
      reads("the text on the shell", c.ink, c.surface, 7);
      for (const [name, ground] of [
        ["page", c.canvas],
        ["shell", c.surface],
        ["chosen row", c.selected],
      ] as const)
        reads(`an explanation on the ${name}`, c.muted, ground, 4.5);
      reads("the faint on the page", c.faint, c.canvas, 3);
      for (const [state, colour] of [
        ["blue", c.blue],
        ["green", c.green],
        ["warning", c.warning],
        ["warning text", c.warningInk],
        ["red", c.red],
      ] as const)
        reads(`${state} on the page`, colour, c.canvas, 4.5);
      reads("the button's ink on the brand", c.buttonInk, c.brand, 4.5);
      reads("the primary button hovered", c.buttonInk, c.ink, 4.5);
      reads("the primary button pressed", c.buttonInk, c.mutedInk, 4.5);
      reads("the brand on a chosen row", c.brand, c.selected, 3);
      // What sits on the brand is one colour in a palette, whichever name it is drawn under.
      expect([id, mode, c.button]).toEqual([id, mode, c.brand]);
    }
  }
  expect(failing).toEqual([]);
});

test("each palette is drawn apart from the others, and its light from its dark", () => {
  for (const mode of modes) {
    const drawn = paletteIds.map((id) => ({ id, c: palette(mode, id) }));
    for (const { id, c } of drawn) {
      const other = palette(mode === "dark" ? "light" : "dark", id);
      // What is seen first of a palette: its page, its shell, its text.
      for (const role of ["canvas", "surface", "ink"] as const)
        expect([id, role, other[role]]).not.toEqual([id, role, c[role]]);
      for (const { id: rest, c: r } of drawn) {
        if (rest === id) continue;
        const same = (
          ["canvas", "surface", "selected", "ink", "brand"] as const
        ).every((role) => r[role].toLowerCase() === c[role].toLowerCase());
        expect([id, rest, same]).toEqual([id, rest, false]);
      }
    }
  }
});
