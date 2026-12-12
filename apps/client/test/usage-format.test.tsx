import { describe, expect, test } from "nsh/test";
import { formatUsd } from "../src/pages/tasks/usage";

describe("usage formatting and additive contract", () => {
  test("formatUsd formats <$0.01, 4 significant digits, and dash for unpriced", () => {
    expect(formatUsd(null)).toBe("—");
    expect(formatUsd(undefined)).toBe("—");
    expect(formatUsd(0)).toBe("$0.00");
    expect(formatUsd(0.0001)).toBe("<$0.01");
    expect(formatUsd(0.0099)).toBe("<$0.01");
    expect(formatUsd(0.12346)).toBe("$0.1235");
    expect(formatUsd(1.2346)).toBe("$1.235");
    expect(formatUsd(12.346)).toBe("$12.35");
  });
});
