import { expect, test } from "nsh/test";
import { systemFont } from "../src/components/theme";
import { createLanguagePreference, useText } from "../src/i18n";

// The app is drawn in the face it ships, JetBrains Mono (`theme.ts`), and what the system has
// comes after it. Appearance says the same of an empty interface font.
const language = createLanguagePreference();
const text = useText();

test("the stack is the shipped face, then the system's monospace faces, then its Chinese ones", () => {
  const faces = systemFont.split(", ");
  expect(faces[0]).toBe("JetBrains Mono");
  expect(faces[1]).toBe("ui-monospace");
  expect(faces.at(-1)).toBe("sans-serif");
  expect(faces).toContain('"PingFang SC"');
});

test("Appearance names the shipped face, in both languages, as what an empty interface font means", () => {
  const face = systemFont.split(",")[0];
  language.set("en");
  expect(text("shippedFont")).toBe(face);
  language.set("zh");
  expect(text("shippedFont")).toBe(face);
});
