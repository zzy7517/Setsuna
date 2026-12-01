import type { LocalTheme } from "../../components/local-themes";
import type { ThemeColors } from "@eta/client-contracts/themes";
import { Picker, Share } from "nsh";
import { parseThemeFile, themeFile } from "../../components/local-themes";

/**
 * A theme file in and out of Appearance: read with the system's picker (every platform has one
 * for files), given out as the text of the file for the share sheet or the clipboard. What the
 * file holds is `components/local-themes`'s `parseThemeFile` and `themeFile`; this is only the
 * way to and from the device.
 */

/** Reads a theme file the user picks: what it holds, or why it is not a theme; undefined when
 * nothing was picked, or the picker is not available here. */
export async function pickThemeFile(): Promise<
  { theme: Omit<LocalTheme, "id"> } | { problem: string } | undefined
> {
  let picked;
  try {
    picked = await Picker.pickFiles({
      filters: [{ name: "Theme", extensions: ["json"] }],
    });
  } catch {
    return undefined;
  }
  const file = picked[0]?.file;
  if (!file) return undefined;
  return parseThemeFile(await file.text());
}

/**
 * Hands the theme's file to the share sheet where there is one (`text`, for a message, a note,
 * a file another device opens), and says whether it did: elsewhere the caller offers the text
 * itself.
 */
export async function shareThemeFile(theme: LocalTheme): Promise<boolean> {
  try {
    if (!(await Share.available())) return false;
    await Share.show({ text: themeFile(theme) });
    return true;
  } catch {
    return false;
  }
}

/** A built-in palette as a file carries a theme, read back from what the app draws for each
 * role the shared themes name. */
export function rolesOf(c: {
  canvas: string;
  surface: string;
  selected: string;
  strong: string;
  faint: string;
  ring: string;
  muted: string;
  mutedInk: string;
  ink: string;
  red: string;
  warningInk: string;
  warning: string;
  green: string;
  blue: string;
  button: string;
}): ThemeColors {
  return {
    base: c.canvas,
    mantle: c.surface,
    surface0: c.selected,
    surface2: c.strong,
    overlay1: c.faint,
    overlay2: c.ring,
    subtext0: c.muted,
    subtext1: c.mutedInk,
    text: c.ink,
    red: c.red,
    peach: c.warningInk,
    yellow: c.warning,
    green: c.green,
    teal: c.green,
    sapphire: c.blue,
    blue: c.blue,
    mauve: c.button,
    lavender: c.blue,
    pink: c.red,
  };
}
