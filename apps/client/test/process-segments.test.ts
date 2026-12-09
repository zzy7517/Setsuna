import type { RunBlock } from "@eta/client-contracts";
import { expect, test } from "nsh/test";
import { processSegments } from "../src/pages/chat/process-segments";

const thinking = (id: string): RunBlock => ({
  type: "thinking",
  id,
  text: id,
});
const steer = (id: string): RunBlock => ({ type: "steer", id });

test("one process when nothing was inserted", () => {
  expect(
    processSegments([thinking("a")], false).map((segment) => segment.id),
  ).toEqual(["start"]);
});

test("an insert starts another process and keeps the steps before it", () => {
  const segments = processSegments(
    [thinking("a"), steer("s"), thinking("b")],
    false,
  );
  expect(
    segments.map((segment) => [
      segment.id,
      segment.steps.map((step) => step.id),
    ]),
  ).toEqual([
    ["start", ["a"]],
    ["s", ["b"]],
  ]);
});

test("a finished reply does not keep an empty process after an insert", () => {
  expect(
    processSegments([thinking("a"), steer("s")], false).map(
      (segment) => segment.id,
    ),
  ).toEqual(["start"]);
});

test("a live reply keeps the new process before its first step", () => {
  expect(
    processSegments([thinking("a"), steer("s")], true).map((segment) => [
      segment.id,
      segment.steps.length,
    ]),
  ).toEqual([
    ["start", 1],
    ["s", 0],
  ]);
});

test("an insert before any step is only the new process", () => {
  expect(
    processSegments([steer("s"), thinking("b")], false).map(
      (segment) => segment.id,
    ),
  ).toEqual(["s"]);
});

test("a live reply with no steps yet is one empty process", () => {
  expect(processSegments([], true)).toEqual([{ id: "start", steps: [] }]);
});

test("inserts in a row leave the steps in the process the last one started", () => {
  const segments = processSegments(
    [thinking("a"), steer("s1"), steer("s2"), thinking("b")],
    false,
  );
  expect(
    segments.map((segment) => [
      segment.id,
      segment.steps.map((step) => step.id),
    ]),
  ).toEqual([
    ["start", ["a"]],
    ["s2", ["b"]],
  ]);
});
