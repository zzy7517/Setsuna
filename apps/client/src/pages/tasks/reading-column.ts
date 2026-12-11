import type { ChatWidth } from "../settings/appearance";

/**
 * How wide the desktop task page's reading column is.
 *
 * It tracks the page it sits in: 70% of that page (the row that holds the
 * column and the property rail), never under 56rem and never over the chat
 * width the reader picked. A chat width under the floor does not pull the
 * column under the floor. The "full" chat width has no pixel cap of its own,
 * so the column stops at 70rem.
 */

/** 56rem. A desktop column does not read narrower than this. */
const readingFloor = 896;
/** 70rem. Where the chat width does not name a cap. */
const readingCeil = 1120;

/** The chat column's widths, the steps Appearance offers. On the 4px grid. */
const chatColumnCaps = {
  extraNarrow: 600,
  compact: 640,
  standardNarrow: 720,
  standard: 1040,
  wide: 1120,
} as const;

/**
 * The column where the page is not the desktop split (a phone, a tablet, a
 * task docked in the chat panel): the width that column already had.
 */
export const restingColumn = 728;

/** How many new entries the jump control writes out. Past this it is `9+`. */
const jumpCountCap = 9;

/**
 * The chat column's cap for a setting, or `undefined` when the setting is
 * "full" (no cap). `sidebarCollapsed` is the desktop icon rail, which draws
 * the standard width one step in.
 */
export function chatColumnCap(
  width: ChatWidth,
  sidebarCollapsed: boolean,
): number | undefined {
  if (width === "wide") return undefined;
  if (width === "extra-narrow") return chatColumnCaps.extraNarrow;
  if (width === "compact") return chatColumnCaps.compact;
  if (width === "standard" && sidebarCollapsed)
    return chatColumnCaps.standardNarrow;
  return chatColumnCaps.standard;
}

/**
 * The desktop reading column, in pixels. `container` is the page row (the
 * column and the rail together). `cap` is the chat width, or `undefined` for
 * the full setting.
 */
export function readingColumnWidth(
  container: number,
  cap: number | undefined,
): number {
  const ceiling = Math.max(readingFloor, cap ?? readingCeil);
  const preferred = container * 0.7;
  return Math.round(Math.max(readingFloor, Math.min(preferred, ceiling)));
}

/** The jump control's count: the number, or `9+` past the cap. */
export function formatJumpCount(count: number): string {
  if (count > jumpCountCap) return `${jumpCountCap}+`;
  return String(Math.max(0, count));
}
