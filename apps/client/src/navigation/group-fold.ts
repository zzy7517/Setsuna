import { signal, Storage } from "nsh";
import type { GroupSectionName } from "./group-sections";

/**
 * Which of the sidebar's sections are folded, kept on this device like the sort is
 * (`./group-sort-preference`). The archived one starts folded: it is the foot of the list, not
 * its front; the others start open. A folded section still shows what is unread and the group
 * that is open (`shownWhenFolded`), so folding hides the quiet rows only.
 */
const key = "eta.groups-folded.v1";

const names: readonly GroupSectionName[] = [
  "waiting",
  "working",
  "other",
  "archived",
];

const folded = signal<Readonly<Record<string, boolean>>>({});

let loaded = false;
let chosen = false;

/** The sections a stored choice names, or none when what was stored is not one. */
function entriesIn(raw: string): Record<string, boolean> {
  try {
    const saved: unknown = JSON.parse(raw);
    if (!saved || typeof saved !== "object" || Array.isArray(saved)) return {};
    const held = saved as Record<string, unknown>;
    return Object.fromEntries(
      names
        .filter((name) => typeof held[name] === "boolean")
        .map((name) => [name, held[name] as boolean]),
    );
  } catch {
    return {};
  }
}

function load() {
  if (loaded) return;
  loaded = true;
  void Storage.getItem(key)
    .then((raw) => {
      // A choice made before storage answered is newer than what it held.
      if (chosen || !raw) return;
      folded.set(entriesIn(raw));
    })
    .catch(() => {});
}

export function sectionFolded(section: GroupSectionName): boolean {
  load();
  return folded()[section] ?? section === "archived";
}

export function setSectionFolded(
  section: GroupSectionName,
  value: boolean,
): void {
  load();
  chosen = true;
  const next = { ...folded(), [section]: value };
  folded.set(next);
  void Storage.setItem(key, JSON.stringify(next)).catch(() => {});
}
