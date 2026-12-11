import type { JSX, ScrollRef } from "nsh";
import { cleanup, effect, signal, View } from "nsh";
import { Button, grow, SmoothScroll } from "../../components";
import { layer, space } from "../../components/tokens";
import { uiText } from "../../i18n";
import { formatJumpCount } from "./reading-column";

/** Within this many points of the end, a new round is followed (DESIGN §12). */
const followThreshold = 64;
/** A press may open a fold there. Follow stays off until that growth is laid out,
 * so the pressed row is not scrolled away. */
const followHold = 150;

/**
 * The task page's body. A task longer than the screen opens on its newest round;
 * a shorter one stays at the top. A round that arrives while the reader is near
 * the end is followed; once they have scrolled up, it is not. Another task opens
 * on its own end.
 *
 * Entries that arrive while the reader is away from that end are counted, and a
 * control at the bottom right jumps back. The count uses the same "near the end"
 * judgement as the follow, not a second one.
 */
export function TaskPageScroll(props: {
  taskId: string;
  /** False hides the bar, as the phone and tablet pages do. */
  scrollbar?: false;
  /** How many timeline entries are showing. Growth while away from the end is the jump count. */
  entries?: number;
  /**
   * False where the page draws the jump control itself (the desktop column, over
   * its reply box). Otherwise the control floats at the bottom right of the scroll.
   */
  jump?: false;
  /** The count of entries that arrived off screen. */
  onFresh?: (count: number) => void;
  /** Hands back the way to the newest round, for a control the page draws. */
  bindStick?: (stick: () => void) => void;
  children: JSX.Element;
}) {
  let scroll: ScrollRef | undefined;
  /** The reader is near the end, so a round that arrives is followed. */
  let pinned = true;
  /** This task has been placed on its end once. Until then a scroll event is the
   * start position, not the reader leaving it. */
  let placed = false;
  /** A stick we just asked for: its scroll event is not the reader moving. */
  let sticking = false;
  /** The task the stick belongs to. A host update can read the same id again;
   * that is not another task, and must not pull a reader back down. */
  let stuckFor = "";
  /** Entries already seen for this task. Growth past this, while away, is fresh. */
  let seen = 0;
  let countedFor = "";
  const following = signal(true);
  const fresh = signal(0);
  let timer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(timer));
  const hold = () => {
    following.set(false);
    clearTimeout(timer);
    timer = setTimeout(() => following.set(true), followHold);
  };
  const stick = (y: number) => {
    sticking = true;
    placed = true;
    scroll?.scrollTo({ y, animated: false });
    queueMicrotask(() => {
      sticking = false;
    });
  };
  const stickToEnd = () => {
    pinned = true;
    fresh.set(0);
    stick(Number.MAX_SAFE_INTEGER);
  };
  props.bindStick?.(stickToEnd);
  // Another task starts at its own end, even when the reader had scrolled up on
  // the one before, and even when the new body is the same height.
  effect(() => {
    const id = props.taskId;
    if (id === stuckFor) return;
    stuckFor = id;
    pinned = true;
    placed = false;
    following.set(true);
    fresh.set(0);
    queueMicrotask(() => {
      if (props.taskId !== id) return;
      stick(Number.MAX_SAFE_INTEGER);
    });
  });
  effect(() => {
    const id = props.taskId;
    const n = props.entries ?? 0;
    if (id !== countedFor) {
      countedFor = id;
      seen = n;
      return;
    }
    const added = n - seen;
    seen = n;
    if (added > 0 && !pinned) fresh.set(fresh() + added);
  });
  let told = -1;
  effect(() => {
    const n = fresh();
    if (n === told) return;
    told = n;
    props.onFresh?.(n);
  });
  // Read once: a second read of children would build them twice.
  const children = props.children;
  const showJump = () => props.jump !== false && fresh() > 0;
  return (
    <View style={{ ...grow, position: "relative" }}>
      <SmoothScroll
        testID="task-page"
        ref={(node) => {
          scroll = node;
        }}
        style={grow}
        scrollEventThrottle={16}
        {...(props.scrollbar === false ? { scrollbar: false as const } : {})}
        onTouchStartCapture={hold}
        onKeyDown={hold}
        onLayout={() => {
          // The reply box below the page takes its height after the body. The
          // port gets shorter, and a stick from the taller port leaves the
          // newest round under that box.
          if (!placed || (pinned && following()))
            stick(Number.MAX_SAFE_INTEGER);
        }}
        onScroll={(event) => {
          if (!placed || sticking) return;
          const gap =
            event.contentSize.height - event.offset.y - event.size.height;
          pinned = gap < followThreshold;
          if (pinned) fresh.set(0);
        }}
      >
        <View
          onLayout={() => {
            if (!placed || (pinned && following()))
              stick(Number.MAX_SAFE_INTEGER);
          }}
        >
          {children}
        </View>
      </SmoothScroll>
      <If when={showJump()}>
        <View
          testID="jump-latest"
          style={{
            position: "absolute",
            right: space[16],
            bottom: space[16],
            zIndex: layer.sticky,
          }}
        >
          <Button
            icon="down"
            label={uiText("jumpToLatest", {
              count: formatJumpCount(fresh()),
            })}
            onPress={stickToEnd}
          />
        </View>
      </If>
    </View>
  );
}
