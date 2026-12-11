/**
 * The roles a theme file holds, one `#rrggbb` each: what the client draws a theme of the user's
 * own with (`apps/client/src/components/local-themes.ts`), and the shape an exported theme has.
 * The names follow Catppuccin's roles, the palette they come from.
 */
export interface ThemeColors {
  base: string;
  mantle: string;
  surface0: string;
  surface2: string;
  overlay1: string;
  overlay2: string;
  subtext0: string;
  subtext1: string;
  text: string;
  red: string;
  peach: string;
  yellow: string;
  green: string;
  teal: string;
  sapphire: string;
  blue: string;
  mauve: string;
  lavender: string;
  pink: string;
}
