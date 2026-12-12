import { expect, test } from "nsh/test";
import { attentionTitle, titleSurface } from "../src/services/attention";
import {
  chatUnreadTotal,
  formatUnread,
  shouldMarkRead,
} from "../src/services/unread";

const looking = {
  active: true,
  atEnd: true,
  connected: true,
  seq: 4,
  unread: 1,
  markedSeq: 0,
};

test("a reply is read only while the person is looking at the end", () => {
  expect(shouldMarkRead(looking)).toBe(true);
  // In the background, or the window visible without the focus.
  expect(shouldMarkRead({ ...looking, active: false })).toBe(false);
  // Scrolled up into older messages: the new reply is not on screen.
  expect(shouldMarkRead({ ...looking, atEnd: false })).toBe(false);
  // A reply still being written is not unread, so nothing is marked.
  expect(shouldMarkRead({ ...looking, unread: 0 })).toBe(false);
  expect(shouldMarkRead({ ...looking, seq: 0 })).toBe(false);
  expect(shouldMarkRead({ ...looking, connected: false })).toBe(false);
  // The same seq is not sent again.
  expect(shouldMarkRead({ ...looking, markedSeq: 4 })).toBe(false);
  expect(shouldMarkRead({ ...looking, markedSeq: 3, seq: 4 })).toBe(true);
});

test("unread badges cap at 99 and archived chats stay out of the total", () => {
  expect(formatUnread(0)).toBeUndefined();
  expect(formatUnread(1)).toBe("1");
  expect(formatUnread(99)).toBe("99");
  expect(formatUnread(100)).toBe("99+");
  expect(
    chatUnreadTotal([
      { archived: false, unread: 2 },
      { archived: false, unread: 3 },
      { archived: true, unread: 9 },
    ]),
  ).toBe(5);
});

test("the window title carries the unread count only while the app is away", () => {
  expect(attentionTitle(false, 4)).toBe("(4) Yuki");
  expect(attentionTitle(false, 120)).toBe("(99+) Yuki");
  expect(attentionTitle(false, 0)).toBe("Yuki");
  expect(attentionTitle(true, 4)).toBe("Yuki");
});

test("only a desktop is asked for a window to title; a web page titles its document", () => {
  // nsh throws from `currentWindow()` anywhere but a desktop, the web included.
  for (const os of ["macos", "windows", "linux"])
    expect(titleSurface(os)).toBe("window");
  expect(titleSurface("web")).toBe("page");
  for (const os of ["ios", "android"]) expect(titleSurface(os)).toBe("none");
});
