import type { InboxItemView } from "@eta/client-contracts";
import { uiText } from "../../i18n";

const LINE = {
  question: "inboxLineQuestion",
  draft: "inboxLineDraft",
  review: "inboxLineReview",
  blocked: "inboxLineBlocked",
  failed: "inboxLineFailed",
  created: "inboxLineCreated",
} as const;

/** The row's second line: who did what, or the brand line when a snooze has come back unread. */
export function inboxSecondLine(
  item: InboxItemView,
  actorName: string,
): { text: string; woke: boolean } {
  if (item.woke === "due" && item.unread) {
    return {
      text: uiText("inboxSnoozeReturned", { count: item.held }),
      woke: true,
    };
  }
  const action =
    item.kind === "comment"
      ? item.detail.trim() || uiText("inboxKindComment")
      : uiText(LINE[item.kind]);
  const name = actorName.trim();
  return {
    text: name === "" ? action : uiText("inboxLineBy", { name, action }),
    woke: false,
  };
}
