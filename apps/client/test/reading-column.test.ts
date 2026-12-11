import { expect, test } from "nsh/test";
import {
  chatColumnCap,
  formatJumpCount,
  readingColumnWidth,
  restingColumn,
} from "../src/pages/tasks/reading-column";

// The desktop task page's reading column: 70% of the page row, never under
// 56rem (896), never over the chat width. A chat width under that floor does
// not pull the column under it. Tablet and phone keep the column they had.

test("at 1440 the column sits between 896 and the chat width", () => {
  // Standard chat width is 1040. 70% of a 1440 page is 1008.
  expect(readingColumnWidth(1440, chatColumnCap("standard", false))).toBe(1008);
  // The full setting has no chat cap, so the column stops at 70rem.
  expect(readingColumnWidth(1440, chatColumnCap("wide", false))).toBe(1008);
  expect(readingColumnWidth(2000, chatColumnCap("wide", false))).toBe(1120);
  // A wider page stops at the chat width.
  expect(readingColumnWidth(2000, chatColumnCap("standard", false))).toBe(1040);
});

test("a chat width of 600 narrows the column, and not below 896", () => {
  const wide = readingColumnWidth(1440, chatColumnCap("standard", false));
  const narrow = readingColumnWidth(1440, chatColumnCap("extra-narrow", false));
  expect(narrow).toBeLessThan(wide);
  expect(narrow).toBe(896);
  expect(readingColumnWidth(1440, chatColumnCap("compact", false))).toBe(896);
  // The icon rail draws the standard chat one step in (720), still under the floor.
  expect(readingColumnWidth(1440, chatColumnCap("standard", true))).toBe(896);
});

test("the page beside an expanded sidebar and a 320 rail still clears 896", () => {
  // 1440 window, sidebar 288, so the task page row is what is left.
  const page = 1440 - 288;
  const column = readingColumnWidth(page, chatColumnCap("standard", false));
  expect(column).toBeGreaterThanOrEqual(896);
  expect(column).toBeLessThanOrEqual(1040);
});

test("the push layouts keep the column width they already had", () => {
  // Phone, tablet and a task docked in the chat panel do not use the desktop formula.
  expect(restingColumn).toBe(728);
});

test("the jump count stops at 9+", () => {
  expect(formatJumpCount(1)).toBe("1");
  expect(formatJumpCount(9)).toBe("9");
  expect(formatJumpCount(10)).toBe("9+");
  expect(formatJumpCount(40)).toBe("9+");
});
