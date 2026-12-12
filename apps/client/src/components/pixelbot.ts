import { Avatar, Style } from "@dicebear/core/lite";
import definition from "./pixelbot.json";

/**
 * A Pixelbot, drawn here from the seed. The picture is DiceBear's Pixelbot
 * (CC0, `pixelbot.json`) in the Terminal preset: one phosphor green on a
 * near-black ground, eyes and mouth still chosen by the seed. The library only
 * turns that definition and the seed into SVG, so a face never asks the
 * network. The web and the phone draw the same seed. A seed a person would
 * read as the same one — composed characters, surrounding space, case — draws
 * the same face.
 */

/** Terminal: green pixels on near-black. The other options stay with the seed. */
const terminal = {
  backgroundColor: ["0a0f0a"],
  glowColor: ["4ade80"],
};

// The runtime this app draws in has no `structuredClone`. The style and the
// options are plain JSON, which is all DiceBear clones.
const scope = globalThis as { structuredClone?: <T>(value: T) => T };
if (typeof scope.structuredClone !== "function")
  scope.structuredClone = (value) =>
    JSON.parse(JSON.stringify(value)) as typeof value;

const style = new Style(definition);

/** The seed the picture is drawn from: composed, trimmed, and lower case. */
export function normalizeFaceSeed(seed: string): string {
  return seed.normalize("NFC").trim().toLowerCase();
}

type Drawn = { uri: string; glow: string };

const drawn = new Map<string, Drawn>();

function glowOf(options: object): string {
  const glow = (options as { glowColor?: unknown }).glowColor;
  const color = Array.isArray(glow) ? glow[0] : glow;
  if (typeof color !== "string" || !/^#[0-9a-f]{6}$/i.test(color))
    throw new Error("pixelbot drew no glow");
  return color.toLowerCase();
}

function draw(seed: string): Drawn {
  const key = normalizeFaceSeed(seed);
  const known = drawn.get(key);
  if (known) return known;
  const avatar = new Avatar(style, { seed: key, ...terminal });
  const one = {
    uri: avatar.toDataUri(),
    glow: glowOf(avatar.toJSON().options),
  };
  // Faces seen in one session are few; an agent list is tens, a draw adds four.
  if (drawn.size > 500) drawn.clear();
  drawn.set(key, one);
  return one;
}

/** The face as an SVG data URI. The same seed gives the same URI. */
export function pixelbotUri(seed: string): string {
  return draw(seed).uri;
}

/** The glow the seed paints, `#rrggbb`. A name takes this hue. */
export function pixelbotGlow(seed: string): string {
  return draw(seed).glow;
}
