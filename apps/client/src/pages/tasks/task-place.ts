/** A conversation as the new-task form decides whether it can hold a task. */
export interface TaskPlace {
  kind: string;
  archived: boolean;
  projectId: string;
  participants: readonly unknown[];
}

/**
 * Where a new task can be filed: a group chat that is still open and has two or more members.
 * A chat of one member is a person talking to an agent, and a task does not hang on it. When a
 * project is already chosen, only that project's groups are offered.
 */
export function taskGroups<T extends TaskPlace>(
  conversations: readonly T[],
  projectId?: string,
): T[] {
  return conversations.filter((item) => {
    if (item.kind !== "group" || item.archived) return false;
    if (item.participants.length < 2) return false;
    if (projectId && item.projectId !== projectId) return false;
    return true;
  });
}
