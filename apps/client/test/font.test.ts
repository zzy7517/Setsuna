import { expect, test } from "nsh/test";
import { monospaceFont, systemFont } from "../src/components/theme";
import { createLanguagePreference, useText } from "../src/i18n";

// What people read is drawn in the face the app ships, Geist (`theme.ts`), then what the system
// has; what machines name, in the monospace face it ships, JetBrains Mono, then the system's.
// Appearance says the same of its two empty font fields.
const language = createLanguagePreference();
const text = useText();

test("text is the shipped face, then the system's faces for Latin, then its Chinese ones", () => {
  const faces = systemFont.split(", ");
  expect(faces[0]).toBe("Geist");
  expect(faces[1]).toBe("-apple-system");
  expect(faces.at(-1)).toBe("sans-serif");
  expect(faces).toContain('"PingFang SC"');
  expect(faces).not.toContain("JetBrains Mono");
});

test("what machines name is the shipped monospace face, then the system's monospace ones", () => {
  const faces = monospaceFont.split(", ");
  expect(faces[0]).toBe("JetBrains Mono");
  expect(faces[1]).toBe("ui-monospace");
  expect(faces.at(-1)).toBe("sans-serif");
  expect(faces).toContain('"PingFang SC"');
});

test("Appearance names each shipped face, in both languages, as what an empty field means", () => {
  language.set("en");
  expect(text("shippedFont")).toBe(systemFont.split(",")[0]);
  expect(text("shippedMonoFont")).toBe(monospaceFont.split(",")[0]);
  language.set("zh");
  expect(text("shippedFont")).toBe(systemFont.split(",")[0]);
  expect(text("shippedMonoFont")).toBe(monospaceFont.split(",")[0]);
});
