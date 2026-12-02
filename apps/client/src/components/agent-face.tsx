import { blobatar } from "blobatar";
import { computed, Image, View } from "nsh";
import { Host } from "../services/host";
import {
  avatarFill,
  avatarInk,
  avatarInitial,
  avatarOf,
  patternSvg,
} from "./avatar-custom";
import { faceFrame } from "./face-frame";
import { densityDefaults, textFaces } from "./theme";
import type { TextVariant } from "./theme";
import { radius, weight } from "./tokens";
import { Label } from "./text";

/** The type scale's step a character takes in an avatar of `size`: each step reads in its own
 * range of sizes, so the glyph is never a size the scale does not have. */
function glyphVariant(size: number): TextVariant {
  return size <= 16
    ? "caption"
    : size <= 24
      ? "small"
      : size <= 32
        ? "body"
        : "subtitle";
}

/**
 * The agent's avatar, drawn from its `avatarSeed` (`./avatar-custom`): a face blobatar draws from
 * the seed, or from its id when it never drew one, so a rename keeps it; a character; a built-in
 * pattern; or a picture of the user's own. The web and the phone app draw the same seed. `seed`
 * draws that avatar instead: the editor's, while a draw passes over faces or a new one is being
 * saved.
 */
export function AgentFace(props: {
  id?: string | null;
  seed?: string;
  size?: number;
  testID?: string;
}) {
  const host = Host();
  const density = densityDefaults();
  const type = textFaces();
  const size = () => props.size ?? density().avatar;
  const seed = () =>
    props.seed ?? host?.agent(props.id)?.avatarSeed ?? props.id ?? "agent";
  const name = () => host?.agent(props.id)?.name ?? props.id ?? "";
  const avatar = () => avatarOf(seed());
  const face = () => avatar().kind === "face";
  const box = () => ({
    width: size(),
    height: size(),
    borderRadius: radius.pill,
    flexShrink: 0,
  });
  const fill = () => avatarFill(name());
  const text = () => {
    const one = avatar();
    if (one.kind === "char") return one.text;
    return one.kind === "initial" ? avatarInitial(name()) : "";
  };
  const pattern = () => {
    const one = avatar();
    return one.kind === "pattern" ? one.number : 1;
  };
  const pictureSrc = () => {
    const one = avatar();
    return one.kind === "image" ? one.src : "";
  };
  // Blobatar draws somewhere inside a 100x100 box; show the square around this
  // face so it fills the avatar like the design's solid circle, whole.
  const src = computed(() => {
    const frame = faceFrame(seed());
    return `data:image/svg+xml;utf8,${encodeURIComponent(
      blobatar(seed()).replace(
        'viewBox="0 0 100 100"',
        `viewBox="${frame.x} ${frame.y} ${frame.size} ${frame.size}"`,
      ),
    )}`;
  });
  const picture = (src: string) => (
    <Image src={src} fadeDuration={0} style={box()} />
  );
  return (
    <If
      when={avatar().kind === "image"}
      else={
        <If
          when={avatar().kind === "pattern"}
          else={
            <If
              when={avatar().kind === "char" || avatar().kind === "initial"}
              else={picture(src())}
            >
              <View
                testID={props.testID}
                accessibilityElementsHidden
                style={{
                  ...box(),
                  backgroundColor: fill(),
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Label
                  variant={glyphVariant(size())}
                  weight={700}
                  lines={1}
                  style={{ color: avatarInk(fill()) }}
                >
                  {text()}
                </Label>
              </View>
            </If>
          }
        >
          {picture(
            `data:image/svg+xml;utf8,${encodeURIComponent(
              patternSvg(pattern(), fill(), avatarInk(fill())),
            )}`,
          )}
        </If>
      }
    >
      <View style={{ ...box(), overflow: "hidden" }}>
        {picture(pictureSrc())}
      </View>
    </If>
  );
}

/**
 * The user's own face ("Me"): the design's grey disc with two dark eyes, the
 * same in both themes. The routine report's feedback thread draws it.
 * @public
 */
export function UserFace(props: { size?: number }) {
  const size = () => props.size ?? 20;
  const eye = (left: number) => ({
    position: "absolute" as const,
    left: size() * left,
    top: size() * 0.4,
    width: Math.max(1, Math.round(size() * 0.12)),
    height: Math.max(1, Math.round(size() * 0.2)),
    // design-value: the drawn face's own ink, the same in both themes
    backgroundColor: "#2b2b2b",
  });
  return (
    <View
      accessibilityElementsHidden
      style={{
        width: size(),
        height: size(),
        borderRadius: size() / 2,
        // design-value: the drawn face's own skin, the same in both themes
        backgroundColor: "#b8b8b8",
        flexShrink: 0,
      }}
    >
      <View style={eye(0.3)} />
      <View style={eye(0.58)} />
    </View>
  );
}
