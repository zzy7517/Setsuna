import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/chat-card-widths.tsx";
const taskCardLabel =
  "label:Task card #414 Align draft and confirmed task cards with chat content width";
const phoneTaskCardLabel =
  "label:Task #414 Align draft and confirmed task cards with chat content width";

function assertAligned(
  app: Awaited<ReturnType<typeof open>>,
  cardSelector: string,
  expectedColumnWidth?: number,
) {
  const column = app.layout("id:conversation-messages")!;
  // A reply's own row, with its name and time: as wide as the reply's blocks.
  const meta = app.layout("id:reply-meta >> nth=0")!;
  const draftHead = app.layout("label:Task draft")!;
  const cardHead = app.layout(cardSelector)!;

  expect(column.width).toBeGreaterThan(0);
  if (expectedColumnWidth !== undefined)
    expect(column.width).toBe(expectedColumnWidth);

  // Both cards draw a 1px border around their head button; outer edges match
  // the reply column's blocks (a reply's own row / reply prose) to the pixel.
  const draftLeft = draftHead.x - 1;
  const draftRight = draftHead.x + draftHead.width + 1;
  const cardLeft = cardHead.x - 1;
  const cardRight = cardHead.x + cardHead.width + 1;
  const processLeft = meta.x;
  const processRight = meta.x + meta.width;

  expect(draftLeft).toBe(processLeft);
  expect(draftRight).toBe(processRight);
  expect(cardLeft).toBe(processLeft);
  expect(cardRight).toBe(processRight);
}

for (const [setting, expectedWidth] of [
  ["extra-narrow", 600],
  ["compact", 640],
  ["standard", 1040],
  ["wide", undefined],
] as const) {
  test(`draft and task cards align with reply edges under ${setting} chat width`, async () => {
    const app = await open(fixture, {
      width: 1920,
      height: 1000,
      locale: "en-US",
      urlScheme: `eta://fixture?width=${setting}&theme=light`,
    });
    await app.waitFor("label:Task draft");
    assertAligned(app, taskCardLabel, expectedWidth);
    if (setting === "wide") {
      expect(app.layout("id:conversation-messages")!.width).toBeGreaterThan(
        1040,
      );
    }
    if (setting === "standard") {
      await app.press("label:Collapse sidebar");
      await app.waitUntil(
        () => app.layout("id:conversation-messages")?.width === 720,
      );
      assertAligned(app, taskCardLabel, 720);
    }
    app.dispose();
  });
}

test("draft and task cards stay aligned when chat width changes in Settings", async () => {
  const app = await open(fixture, {
    width: 1920,
    height: 1000,
    locale: "en-US",
    urlScheme: "eta://fixture?width=standard&theme=light",
  });
  await app.waitFor("label:Task draft");
  assertAligned(app, taskCardLabel, 1040);

  for (const [choice, expectedWidth] of [
    ["Full", undefined],
    ["Extra narrow", 600],
    ["Narrow", 640],
    ["Standard", 1040],
  ] as const) {
    await app.press("label:Settings");
    await app.waitFor("text:Appearance");
    await app.press("text:Appearance");
    await app.waitFor("label:Chat content width");
    await app.press("label:Chat content width");
    await app.waitFor(`label:${choice}`);
    await app.press(`label:${choice}`);
    await app.press("label:Close");
    await app.waitFor("label:Task draft");
    assertAligned(app, taskCardLabel, expectedWidth);
  }
  app.dispose();
});

test("classic windows change the frame without losing the chat or the settings dialog", async () => {
  const app = await open(fixture, {
    platform: "web",
    width: 1280,
    height: 800,
    locale: "en-US",
    urlScheme: "eta://fixture?width=standard&theme=light",
  });
  await app.waitFor("label:Task draft");
  await app.press("label:Settings");
  await app.press("text:Appearance");
  await app.press("label:Windows XP");
  await app.waitUntil(() => app.count("id:window-caption") === 2);
  const current = "role:dialog >> label:Appearance";
  const other = "role:dialog >> label:Notifications";
  await app.hover(other);
  expect(app.accessibility(current)?.selected).toBe(true);
  expect(app.accessibility(other)?.selected).toBe(false);
  expect(app.layout(current)!.clipped).toBe(false);
  await app.press("label:Windows 98");
  expect(app.layout(current)!.clipped).toBe(false);
  await app.press("label:Close");
  await app.waitFor("label:Task draft");
  await app.waitUntil(() => app.count("id:window-caption") === 1);
  const bar = app.layout("id:window-caption")!;
  const status = app.layout("id:island-capsule")!;
  expect(status.y).toBeGreaterThanOrEqual(bar.y);
  expect(status.y + status.height).toBeLessThanOrEqual(bar.y + bar.height);
  const editor = app.layout("id:eta-editor")!;
  await app.type("id:eta-editor", "Keep this draft");
  expect(app.layout("id:eta-editor")).toEqual(editor);
  await app.press("id:window-caption >> label:Appearance");
  await app.waitFor("label:Mono");
  await app.press("label:Mono");
  await app.waitUntil(() => !app.shows("id:window-caption"));
  await app.press("label:Close");
  await app.waitFor("label:Task draft");
  expect(app.shows("id:eta-editor >> text:Keep this draft")).toBe(true);
  app.dispose();
});

test("phone keeps draft and task cards full column width", async () => {
  const app = await open(fixture, {
    width: 390,
    height: 844,
    locale: "en-US",
    urlScheme: "eta://fixture?width=standard&theme=light",
  });
  await app.waitFor("text:eta");
  await app.press("text:eta");
  await app.waitFor("label:Task draft");
  assertAligned(app, phoneTaskCardLabel, 390);
  app.dispose();
});
