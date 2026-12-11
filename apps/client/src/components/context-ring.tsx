import type { ContextReading } from "@eta/client-contracts";
import type { JSX } from "nsh";
import { displayContext } from "@eta/client-contracts";
import {
  cleanup,
  computed,
  createMotion,
  effect,
  Image,
  reduceMotion,
  signal,
  untracked,
  View,
} from "nsh";
import { formatLocale, uiText } from "../i18n";
import { followSession, useHost } from "../services/host";
import { hint } from "./controls";
import { motion } from "./motion";
import { colors, fill } from "./theme";

/** Follow the main session selected by this member row. */
export function useContextUsage(session: () => string | undefined) {
  const host = useHost();
  followSession(session);
  return computed(() => {
    const id = session();
    if (!id) return undefined;
    const reading = host.section<ContextReading>(`sessions.${id}`, "context");
    return displayContext(reading, id, formatLocale());
  });
}

/**
 * What a reading changing from `from` to `to` draws: the shorter of the two arcs at full, under
 * the longer one, which fades over `motion.ring` — in as the reading grew (0→1), out as it shrank
 * (1→0). The two are the same block of blue where they overlap, so the part the reading gained
 * comes in where it is and the part it lost goes out where it was: neither of them travels, and
 * what shows at rest is the new reading.
 *
 * The ring is one image drawn from the reading (an arc is not a style the engine transitions), so
 * the length itself cannot be eased: two arcs are, the shorter one drawn under the longer one,
 * and a change is the longer one arriving or leaving.
 */
export function crossfade(from: number, to: number) {
  const grew = to > from;
  return {
    under: Math.min(from, to),
    over: Math.max(from, to),
    fade: [grew ? 0 : 1, grew ? 1 : 0] as [number, number],
  };
}

/** One image of the ring in its box: the track it is drawn on, and `fraction` of the circle in
 * `colour` from the top, clockwise — each left out when it is not given. */
function ringImage(
  box: number,
  radius: number,
  parts: { track?: string; arc?: { colour: string; fraction: number } },
) {
  const centre = box / 2;
  const circle = `<circle cx="${centre}" cy="${centre}" r="${radius}" fill="none" stroke-width="3"`;
  const circumference = 2 * Math.PI * radius;
  const length = (parts.arc?.fraction ?? 0) * circumference;
  const track = parts.track
    ? `${circle} stroke="${parts.track}" stroke-opacity=".03"/>`
    : "";
  const arc =
    parts.arc && length > 0
      ? `<g transform="rotate(-90 ${centre} ${centre})">${circle} stroke="${parts.arc.colour}" stroke-dasharray="${length} ${circumference - length}"/></g>`
      : "";
  return `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${box} ${box}">${track}${arc}</svg>`,
  )}`;
}

/**
 * The context ring around a face: one arc per source, in the web's colours, starting at the top.
 * The geometry is the web member ring's (a 48 box, radius 20, 3 wide, a 0.75 gap between arcs);
 * the Captain's rail ring passes its own tighter box and radius.
 *
 * A reading that changes draws it over `motion.ring` (`crossfade`), on the engine, so nothing runs
 * per frame in the app for it; with less motion asked for the ring is at the new reading at once,
 * and the first reading it shows turns nothing.
 */
export function ContextRing(props: {
  /** How full the context is (`useContextUsage`); undefined draws only the empty track. */
  usage: () => ReturnType<typeof displayContext> | undefined;
  size: number;
  children: JSX.Element;
  box?: number;
  radius?: number;
  /** Whether hovering or reading the ring says the numbers (off where the parent already speaks). */
  label?: boolean;
}) {
  const c = colors();
  const usage = () => props.usage();
  const box = () => props.box ?? 48;
  const radius = () => props.radius ?? 20;
  /** How much of the circle the reading fills: 0 without a reading, and never past the circle. */
  const reading = () => Math.min(1, Math.max(0, usage()?.fraction ?? 0));
  const track = () => ringImage(box(), radius(), { track: c().ink });
  /** The arc `fraction` of the circle takes, as the image that draws it. */
  const arcImage = (fraction: number) =>
    ringImage(box(), radius(), {
      arc: { colour: c().blue, fraction },
    });

  // The reading changing in place: the two arcs a change draws (`crossfade`), the longer one
  // fading in or out on the engine while the shorter one stays put. Only while that plays does
  // the fading arc carry an opacity of its own: at rest there is one arc and nothing bound.
  const under = signal(untracked(reading));
  const over = signal(untracked(reading));
  const fade = createMotion();
  const fading = signal(false);
  /** The reading the ring is at, or turning to. */
  let shown = untracked(reading);
  let runs = 0;
  effect(() => {
    const to = reading();
    if (to === shown) return;
    const run = ++runs;
    const from = shown;
    shown = to;
    // Less motion asked for: the ring is at the new reading, at once.
    if (reduceMotion()) {
      fading.set(false);
      under.set(to);
      over.set(to);
      return;
    }
    const steps = crossfade(from, to);
    // The fading arc is at the end of the fade it comes from before it is drawn, so that what it
    // shows is the reading the ring is at until the engine starts it: nothing of the change is
    // there for a frame. Then it is shown, then the arc it carries is the new one.
    fade.opacity.set(steps.fade[0]);
    fading.set(true);
    if (steps.over !== from) over.set(steps.over);
    if (steps.under !== from) under.set(steps.under);
    void fade
      .play({
        keyframes: { opacity: steps.fade },
        duration: motion.ring,
        // Growing fills: the reading comes on. Shrinking lets go: it goes away.
        easing: steps.fade[0] === 0 ? motion.open : motion.close,
      })
      .then(({ finished }) => {
        if (run !== runs || !finished) return;
        // Both arcs at the reading, and the fade let go: said in this order, so the arc that
        // faded out is the one under it by the time it comes back.
        under.set(to);
        over.set(to);
        fading.set(false);
      });
  });
  cleanup(() => fade.stop());

  const label = () => {
    const current = usage();
    return current && props.label !== false
      ? uiText("contextRing", { detail: current.detail })
      : undefined;
  };
  return (
    <View
      accessibilityLabel={label()}
      tooltip={hint(label(), c)}
      style={{
        width: props.size,
        height: props.size,
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
      }}
    >
      <Image src={track()} fadeDuration={0} style={fill} />
      <Image src={arcImage(under())} fadeDuration={0} style={fill} />
      <If when={fading()}>
        <Image
          src={arcImage(over())}
          fadeDuration={0}
          style={{ ...fill, opacity: fade.opacity }}
        />
      </If>
      {props.children}
    </View>
  );
}
