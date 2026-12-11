import type { JSX, ScrollRef } from "nsh";
import { cleanup, effect, signal, View } from "nsh";
import { grow, SmoothScroll } from "../../components";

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
 */
export function TaskPageScroll(props: {
  taskId: string;
  /** False hides the bar, as the phone and tablet pages do. */
  scrollbar?: false;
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
  const following = signal(true);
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
  // Another task starts at its own end, even when the reader had scrolled up on
  // the one before, and even when the new body is the same height.
  effect(() => {
    const id = props.taskId;
    if (id === stuckFor) return;
    stuckFor = id;
    pinned = true;
    placed = false;
    following.set(true);
    queueMicrotask(() => {
      if (props.taskId !== id) return;
      stick(Number.MAX_SAFE_INTEGER);
    });
  });
  // Read once: a second read of children would build them twice.
  const children = props.children;
  return (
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
        if (!placed || (pinned && following())) stick(Number.MAX_SAFE_INTEGER);
      }}
      onScroll={(event) => {
        if (!placed || sticking) return;
        const gap =
          event.contentSize.height - event.offset.y - event.size.height;
        pinned = gap < followThreshold;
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
  );
}
