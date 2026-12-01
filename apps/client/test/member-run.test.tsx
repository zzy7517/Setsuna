import { expect, open, test } from "nsh/test";

// A member's run panel reads a reply's run from the member's session. While a reply is queued
// behind the run in flight, that run is not the queued reply's, though the session is at work.

const earlier = "Here is what I found: baseUrl lacks /v1.";
const streaming = "The key is in the environment.";

test("a reply queued behind a run at work does not take that run for its own", async () => {
  const app = await open("./fixtures/member-run.tsx", {
    width: 1440,
    height: 900,
  });
  // The reply at work: the turn's words, the stream, and the clock that runs.
  expect(app.texts()).toContain(earlier);
  expect(app.texts()).toContain(streaming);
  expect(app.texts().some((text) => text.includes("Running"))).toBe(true);

  await app.press("Queue behind");
  // The reply queued behind it: none of that is its, and it is not running.
  expect(app.texts()).not.toContain(streaming);
  expect(app.texts().some((text) => text.includes("Running"))).toBe(false);
  expect(app.texts()).toContain("No transcript yet.");

  // Its run begins: the stream and the clock are its own from then on.
  await app.press("Begin");
  expect(app.texts()).toContain(streaming);
  expect(app.texts().some((text) => text.includes("Running"))).toBe(true);
  expect(app.texts()).not.toContain(earlier);
});
