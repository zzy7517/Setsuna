import { expect, open, test } from "nsh/test";

// A member's run panel reads a reply's run from the member's session. While a reply is queued
// behind the run in flight, that run is not the queued reply's, though the session is at work;
// nor is a view older than the reply's run, though the row already says where the run starts.

const earlier = "Here is what I found: baseUrl lacks /v1.";
const lastStream = "Still checking the key.";
const ownStream = "The key is in the environment.";

/** Whether the panel's clock runs: the only place the header says so. */
const saysRunning = (texts: string[]) =>
  texts.some((text) => text.includes("Running"));

test("a reply queued behind a run at work does not take that run for its own", async () => {
  const app = await open("./fixtures/member-run.tsx", {
    width: 1440,
    height: 900,
  });
  // The reply at work: the turn's words, the stream, and the clock that runs.
  expect(app.texts()).toContain(earlier);
  expect(app.texts()).toContain(lastStream);
  expect(saysRunning(app.texts())).toBe(true);

  await app.press("Queue behind");
  // The reply queued behind it: none of that is its, and it is not running; it waits for its
  // turn as one waits for the agent.
  expect(app.texts()).not.toContain(lastStream);
  expect(saysRunning(app.texts())).toBe(false);
  expect(app.texts()).toContain("Waiting for the agent…");
});

test("a reply is not read from a view older than its run, though its row says where the run starts", async () => {
  const app = await open("./fixtures/member-run.tsx", {
    width: 1440,
    height: 900,
  });
  await app.press("Queue behind");
  await app.press("Run begins");
  // The row is ahead of the view: the view still holds the turn before's rows and stream.
  expect(app.texts()).not.toContain(lastStream);
  expect(app.texts()).not.toContain(earlier);
  expect(saysRunning(app.texts())).toBe(false);
  expect(app.texts()).toContain("Waiting for the agent…");

  // The view catches up: the run's briefing is in, the stream is the run's own.
  await app.press("View catches up");
  expect(app.texts()).toContain(ownStream);
  expect(saysRunning(app.texts())).toBe(true);
  expect(app.texts()).not.toContain(earlier);
});
