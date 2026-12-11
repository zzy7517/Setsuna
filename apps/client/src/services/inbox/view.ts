import type { InboxItemKind } from "@eta/client-contracts";
import { signal } from "nsh";
import { emptyInboxQuery, type InboxListView, type InboxQuery } from "./order";

/**
 * What the inbox is showing, kept wherever its lists are drawn: the page's own list, and the
 * section of an expanded desktop sidebar. It is not the page's own state, so it outlives the
 * page: leaving the inbox for a task and coming back finds the same view and the same filters,
 * as it did when a task opened over the list, and the section draws the rows the filters leave.
 */
export const inboxView = signal<InboxListView>("open");
export const inboxUnreadOnly = signal(false);
export const inboxKind = signal<InboxItemKind | "">("");
/** The sidebar's inbox section is folded: its header stays, and its rows are the page's list. */
export const inboxSectionFolded = signal(false);

/** The query the inbox's own switches make: Unread-only and the kind, on the open view alone. */
export function inboxQuery(): InboxQuery {
  const picked = inboxKind();
  return {
    ...emptyInboxQuery(),
    unread: inboxView() === "open" && inboxUnreadOnly(),
    kinds:
      inboxView() !== "open" || picked === ""
        ? null
        : { values: [picked], negate: false },
  };
}
