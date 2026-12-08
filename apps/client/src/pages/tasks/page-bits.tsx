import type { BoardTaskDetail } from "@eta/client-contracts";
import type { TextPlugin } from "../../components/eta-editor";
import type { JSX, ViewStyle } from "nsh";
import { View } from "nsh";
import { colors, Label, row } from "../../components";
import { radius, shadow, space, weight } from "../../components/tokens";
import { uiText } from "../../i18n";
import { workspaceText } from "./facts";
import { statusName } from "./status";

/**
 * The look of a task's page, said once. The page is read, not scanned: its parts are set apart by
 * the room between them rather than by rules drawn across it; what is a thing of its own (the
 * description, a list, the thread) is a card; and inside a card one row is told from the next by a
 * hairline, never by a box of its own.
 */

/** A card on a task's page. */
export function cardStyle(): ViewStyle {
  const c = colors();
  return {
    borderWidth: 1,
    borderColor: c().border,
    borderRadius: radius.lg,
    backgroundColor: c().canvas,
    boxShadow: shadow().card,
  };
}

/**
 * How wide a task's page gets where nothing stands beside it (a tablet's, and the phone's reply box
 * apart): a line of its text then keeps to the width it is read at, and the page stands in the middle
 * of the screen.
 */
export const pageWidth = 880;

/** A row's height inside a card on the page: a finger's room on a phone, less elsewhere. */
export const pageRowHeight = { touch: 44, regular: 40 } as const;

/** The name of a part of the page, a muted note after it ("0 / 2"), and room for an action. */
export function PartTitle(props: {
  title: string;
  note?: string | undefined;
  right?: JSX.Element;
}) {
  return (
    <View style={{ ...row, alignItems: "center", gap: space[8] }}>
      <Label variant="small" weight={weight.strong}>
        {props.title}
      </Label>
      <If when={props.note}>
        {(note) => (
          <Label variant="caption" tone="muted">
            {note()}
          </Label>
        )}
      </If>
      {props.right}
    </View>
  );
}

/**
 * Where the task stands, in words for one line under its title: its status first, then who works
 * on it and where they work. A parent says only that it does no work itself: its status comes from
 * its subtasks, and it has no worktree of its own.
 */
export function standingOf(
  item: BoardTaskDetail,
  executor: { name: string } | undefined,
): string[] {
  const parent = !!item.children?.length;
  return [
    item.status === "in_review" && !parent
      ? uiText("forYouToCheck2")
      : statusName(item.status),
    parent ? uiText("taskAuto") : undefined,
    executor ? uiText("taskExecutorName", { name: executor.name }) : undefined,
    parent ? undefined : workspaceText(item),
  ].filter((part) => part !== undefined);
}

/**
 * The room a task's description reads with on its page: a paragraph apart from the next, the items
 * of a list too, and air over a heading. In a transcript the blocks are set tight, as they are
 * typed; a description is read on its own, and its headings are what it is looked through by.
 */
export function descriptionRoom(): TextPlugin {
  return {
    name: "descriptionRoom",
    styles: {
      view: () => ({
        paragraph: { marginBottom: space[8] },
        heading1: { marginTop: space[12], marginBottom: space[8] },
        heading2: { marginTop: space[12], marginBottom: space[8] },
        heading3: { marginTop: space[8], marginBottom: space[4] },
        list: { gap: space[4] },
        listItem: { gap: space[4] },
      }),
    },
  };
}
