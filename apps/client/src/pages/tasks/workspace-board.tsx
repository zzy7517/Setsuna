import type { BoardTaskStatus, BoardTaskView } from "@eta/client-contracts";
import type { Layout } from "../../components";
import type { taskDropZones } from "./drag";
import { Scroll, View } from "nsh";
import { colors, grow, Label, row, SmoothScroll } from "../../components";
import { hoverFade } from "../../components/motion";
import { icon, space } from "../../components/tokens";
import { BoardCard } from "./board-card";
import { statusName, TaskGlyph } from "./status";

const mainStatuses: BoardTaskStatus[] = [
  "todo",
  "in_progress",
  "in_review",
  "blocked",
  "done",
];

/** Every column the board draws, in its order: where a task is waited on first, and the two that
 * are put away last. Each one is a column of its own, of the same width and with a card's room:
 * a status that holds a task is not a rail. */
export const visibleStatuses: BoardTaskStatus[] = [
  ...mainStatuses,
  "backlog",
  "cancelled",
];

/** Fixed column width for board view. */
const columnWidth = {
  desktop: 240,
  tablet: 160,
};
const headerHeight = 24;

export function TaskWorkspaceBoard(props: {
  layout: Layout;
  items: BoardTaskView[];
  drag: ReturnType<typeof taskDropZones<BoardTaskStatus>>;
  onOpen: (id: string) => void;
}) {
  const c = colors();
  const tablet = () => props.layout === "tablet";
  const boardDrag = props.drag;
  /** The column the pointer carries a held card over: it washes under it, over the pointer's
   * fade (`hoverFade`), and goes back when the card is dropped or put down. */
  const tinted = (status: BoardTaskStatus) =>
    Boolean(boardDrag.active()) && boardDrag.over() === status;
  const column = (status: BoardTaskStatus) =>
    props.items.filter((task) => task.status === status);
  const colWidth = tablet() ? columnWidth.tablet : columnWidth.desktop;
  return (
    <Scroll
      horizontal
      style={{ ...grow }}
      contentStyle={{
        paddingHorizontal: tablet() ? space[16] : space[24],
        paddingTop: space[12],
        paddingBottom: tablet() ? space[12] : 0,
        gap: space[8],
        height: "100%",
      }}
    >
      <View
        style={{ ...row, gap: space[8], alignItems: "stretch", height: "100%" }}
      >
        <Each of={visibleStatuses}>
          {(status) => (
            <View
              ref={(view) => boardDrag.register(status(), view)}
              onMouseMove={() => boardDrag.pointerOver(status())}
              style={{
                width: colWidth,
                minWidth: 0,
                backgroundColor: tinted(status())
                  ? c().selectedSoft
                  : c().canvas,
                ...hoverFade(),
              }}
            >
              <View
                style={{
                  ...row,
                  gap: tablet() ? space[4] : space[8],
                  height: headerHeight,
                  paddingTop: space[8],
                  paddingLeft: tablet() ? 0 : space[2],
                }}
              >
                <TaskGlyph status={status()} size={icon.sm} />
                <Label variant="small">{statusName(status())}</Label>
                <Label variant="small" tone="muted">
                  {column(status()).length}
                </Label>
              </View>
              <SmoothScroll
                style={{ ...grow, marginTop: space[8] }}
                scrollbar={false}
              >
                <View style={{ gap: space[8] }}>
                  <Each of={column(status())} key={(task) => task.id}>
                    {(task) => (
                      <BoardCard
                        task={task()}
                        layout={props.layout}
                        drag={boardDrag}
                        draggable={
                          props.layout === "desktop" && !task().subtasks
                        }
                        onOpen={() => props.onOpen(task().id)}
                      />
                    )}
                  </Each>
                </View>
              </SmoothScroll>
            </View>
          )}
        </Each>
      </View>
    </Scroll>
  );
}
