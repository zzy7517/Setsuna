import { expect, open, test } from "nsh/test";
import { dotFace, dotSize } from "../src/components/status-dot";
import { motion } from "../src/components/motion";

// The mark of a state (docs/DESIGN.md §9): a failure is a cross and not a colour alone, a state
// under way breathes on the engine, and stands still when the user asks for less motion.

const fixture = "./fixtures/status-dot.tsx";

test("a failed state is a cross when the dot has the room for one, and a disc otherwise", () => {
  expect(dotFace({ failed: true, reduced: false, size: dotSize })).toEqual({
    cross: true,
    moves: false,
  });
  // A picker's small dot cannot carry a cross: it stays a disc.
  expect(dotFace({ failed: true, reduced: false, size: 4 }).cross).toBe(false);
  expect(dotFace({ reduced: false, size: dotSize }).cross).toBe(false);
});

test("a state under way breathes, unless the user asks for less motion", () => {
  expect(dotFace({ running: true, reduced: false, size: dotSize }).moves).toBe(
    true,
  );
  expect(dotFace({ running: true, reduced: true, size: dotSize }).moves).toBe(
    false,
  );
  expect(dotFace({ running: false, reduced: false, size: dotSize }).moves).toBe(
    false,
  );
});

test("a failure's dot is drawn as a cross, not a filled disc; a small one stays a disc", async () => {
  const app = await open(fixture, { width: 400, height: 200 });
  expect(app.viewStyle("id:disc")?.backgroundColor).toBe("#006cb5ff");
  expect(app.viewStyle("id:cross")?.backgroundColor).toBeUndefined();
  expect(app.viewStyle("id:small")?.backgroundColor).toBe("#c61623ff");
});

test("with less motion asked for, a dot under way keeps still over a whole breath", async () => {
  const app = await open(fixture, {
    width: 400,
    height: 200,
    reducedMotion: true,
    clock: {},
  });
  await app.clock!.runFor(motion.pulse.ms / 2);
  expect(app.viewStyle("id:running")?.opacity ?? 1).toBe(1);
  await app.clock!.runFor(motion.pulse.ms);
  expect(app.viewStyle("id:running")?.opacity ?? 1).toBe(1);
});
