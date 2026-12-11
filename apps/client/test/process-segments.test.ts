import type { RunBlock } from "@eta/client-contracts";
import { expect, test } from "nsh/test";
import {
  processPieces,
  processSegments,
} from "../src/pages/chat/process-segments";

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

test("the pieces keep the same processes, and put an insert at each steer", () => {
  const steps = [thinking("a"), steer("s1"), thinking("b"), steer("s2")];
  expect(
    processPieces(steps, 2, true).map((piece) =>
      piece.type === "segment"
        ? [
            "segment",
            piece.segment.id,
            piece.segment.steps.map((step) => step.id),
          ]
        : ["insert", piece.index],
    ),
  ).toEqual([
    ["segment", "start", ["a"]],
    ["insert", 0],
    ["segment", "s1", ["b"]],
    ["insert", 1],
    ["segment", "s2", []],
  ]);
  expect(
    processPieces(steps, 0, false)
      .flatMap((piece) => (piece.type === "segment" ? [piece.segment] : []))
      .map((segment) => segment.id),
  ).toEqual(processSegments(steps, false).map((segment) => segment.id));
});

test("an insert before any step is placed before the first process", () => {
  expect(
    processPieces([steer("s"), thinking("b")], 1, false).map((piece) =>
      piece.type === "segment" ? piece.segment.id : piece.index,
    ),
  ).toEqual([0, "s"]);
});

test("two inserts with nothing between them stay at that one boundary", () => {
  expect(
    processPieces(
      [thinking("a"), steer("s1"), steer("s2"), thinking("b")],
      2,
      false,
    ).map((piece) =>
      piece.type === "segment" ? piece.segment.id : piece.index,
    ),
  ).toEqual(["start", 0, 1, "s2"]);
});

test("inserts the run has not marked yet sit at the open end", () => {
  expect(
    processPieces([thinking("a")], 1, true).map((piece) => piece.type),
  ).toEqual(["segment", "insert"]);
  expect(processPieces([], 1, true).map((piece) => piece.type)).toEqual([
    "insert",
    "segment",
  ]);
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
