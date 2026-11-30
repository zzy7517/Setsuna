/*
 * The host's own runtimes, as they are without a test's registry: oar's, plus Cursor CLI.
 */
import { describe, expect, it } from "vitest";
import { Runtimes } from "../src/runtimes";

describe("the runtimes this host offers", () => {
  // A page asks what the machine has; the host answers from one registry it builds itself. A test
  // that hands in its own never reaches that one, so this is the only guard on it.
  it("builds its own registry, with Cursor CLI beside oar's", () => {
    const runtimes = new Runtimes();
    expect(runtimes.has("claude")).toBe(true);
    expect(runtimes.has("cursor")).toBe(true);
    expect(runtimes.label("cursor")).toBe("Cursor CLI");
  });

  it("offers none of the ids a client cannot draw", () => {
    const runtimes = new Runtimes();
    expect(runtimes.has("eta")).toBe(false);
    expect(runtimes.has("nonesuch")).toBe(false);
  });
});
