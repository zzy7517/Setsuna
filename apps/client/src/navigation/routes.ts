import type { IconName } from "../components/icons";
import type { Message } from "../i18n";
import type { Features } from "../services/features";

export type Page =
  | "chat"
  | "tasks"
  | "routines"
  | "plugins"
  | "settings"
  | "captain"
  | "pending"
  | "more"
  | "onboard";

export type Destination = readonly [Page, Message, IconName];

export const sections: Destination[] = [
  ["chat", "chat", "chat"],
  ["tasks", "tasks", "tasks"],
  ["routines", "routines", "routines"],
  ["plugins", "plugins", "plugins"],
];

/**
 * The sections a host has, given what it serves (`services/features`): the chat always, the rest
 * only where the host has what fills them.
 */
export const sectionsOf = (
  features: Pick<Features, "tasks" | "routines" | "plugins">,
): Destination[] =>
  sections.filter(
    ([page]) =>
      page === "chat" ||
      (page === "tasks" && features.tasks()) ||
      (page === "routines" && features.routines()) ||
      (page === "plugins" && features.plugins()),
  );

export interface Navigation {
  page: Page;
  onNavigate: (page: Page) => void;
}
