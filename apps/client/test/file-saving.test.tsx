import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/file-saving.tsx";
const refusal = "Saving files isn't available on a phone or a tablet";

test("a phone has nowhere to put a saved file, so saving says so", async () => {
  for (const platform of ["ios", "android"] as const) {
    const app = await open(fixture, { platform, locale: "en-US" });
    expect(app.shows("text:savable:no")).toBe(true);
    await app.press("label:Save one");
    await app.waitFor(`text:refused:${refusal}`);
  }
});

test("a desktop is not refused; the write itself is what a headless run cannot do", async () => {
  const app = await open(fixture, { platform: "macos", locale: "en-US" });
  expect(app.shows("text:savable:yes")).toBe(true);
  await app.press("label:Save one");
  // Headless there is no app storage to write into, so the save fails after the guard: what
  // matters here is that it was not the phone's refusal that stopped it.
  await app.waitUntil(() =>
    app.texts().some((text) => text.startsWith("refused:")),
  );
  expect(app.shows(`text:refused:${refusal}`)).toBe(false);
});
