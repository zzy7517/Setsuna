import { signal, Storage } from "nsh";
import { reflow } from "../components/motion";

/**
 * Which list the sidebar shows. A chat is one member (a bot). A group chat is two or more.
 * They are two tabs, kept apart the way DS-Bot's bots and rooms are, and the way Orca keeps a
 * bot's chats off a group's rooms. `kind` stays `group` either way.
 */
export type ChatListKind = "chat" | "group";

const key = "eta.chat-list-tab.v1";

const tab = signal<ChatListKind>("chat");

let loaded = false;
let chosen = false;

function load() {
  if (loaded) return;
  loaded = true;
  void Storage.getItem(key)
    .then((raw) => {
      // A choice made before storage answered is newer than what it held.
      if (chosen) return;
      if (raw === "chat" || raw === "group") tab.set(raw);
    })
    .catch(() => {});
}

/** Two or more members is a group chat. One member, or none yet, is a chat. */
export function chatListKind(conversation: {
  participants: readonly unknown[];
}): ChatListKind {
  return conversation.participants.length >= 2 ? "group" : "chat";
}

export function chatListTab(): ChatListKind {
  load();
  return tab();
}

export function setChatListTab(value: ChatListKind): void {
  load();
  chosen = true;
  // One list's rows leave and the other's come: they make way for each other (§12).
  if (tab() !== value) reflow();
  tab.set(value);
  void Storage.setItem(key, value).catch(() => {});
}
