import type { IconName } from "../components/icons";
import type { Message } from "../i18n";
import type { Features } from "../services/features";

export type Page =
  | "chat"
  | "projects"
  | "tasks"
  | "pr"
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
  ["projects", "projects", "folder"],
  ["pending", "pending", "bell"],
  ["tasks", "tasks", "tasks"],
  ["pr", "pr", "gitBranch"],
  ["routines", "routines", "routines"],
  ["plugins", "plugins", "plugins"],
];

/**
 * The sections a host has, given what it serves (`services/features`): the chat always, the rest
 * only where the host has what fills them.
 */
export const sectionsOf = (
  features: Pick<
    Features,
    "projects" | "pending" | "tasks" | "pullRequests" | "routines" | "plugins"
  >,
): Destination[] =>
  sections.filter(
    ([page]) =>
      page === "chat" ||
      (page === "projects" && features.projects()) ||
      (page === "pending" && features.pending()) ||
      (page === "tasks" && features.tasks()) ||
      (page === "pr" && features.pullRequests()) ||
      (page === "routines" && features.routines()) ||
      (page === "plugins" && features.plugins()),
  );

export interface Navigation {
  page: Page;
  onNavigate: (page: Page) => void;
}
