import { expect, test } from "nsh/test";
import { paletteIds } from "../src/components/palettes";
import { palette } from "../src/components/theme";

test("the app ships two palettes and no more: its own, and the greys", () => {
  expect([...paletteIds]).toEqual(["default", "mono"]);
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
    "ring",
  ] as const;
  for (const mode of ["light", "dark"] as const) {
    const c = palette(mode, "mono");
    for (const role of greys) {
      const [r, g, b] = channels(c[role]);
      expect([role, r === g && g === b]).toEqual([role, true]);
    }
  }
});

test("each palette is drawn apart from the other, in both modes", () => {
  for (const mode of ["light", "dark"] as const) {
    const own = palette(mode);
    const mono = palette(mode, "mono");
    expect(mono.canvas).not.toBe(own.canvas);
    expect(mono.surface).not.toBe(own.surface);
    expect(mono.ink).not.toBe(own.ink);
  }
});
