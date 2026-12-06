import { describe, expect, it } from "vitest";
import { modelAskedFor } from "../src/sessions/model-id";

describe("modelAskedFor", () => {
  it("keeps an id the next launch can pass", () => {
    expect(modelAskedFor("grok-4.7")).toBe("grok-4.7");
    expect(modelAskedFor("grok-4.7-high")).toBe("grok-4.7-high");
  });

  it("drops a display name the CLI will not take as --model", () => {
    expect(modelAskedFor("Grok 4.7 256K High")).toBeNull();
    expect(modelAskedFor("  ")).toBeNull();
    expect(modelAskedFor(null)).toBeNull();
  });
});
