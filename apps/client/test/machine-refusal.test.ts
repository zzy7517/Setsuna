import { WireError } from "@eta/client-contracts/wire";
import { expect, test } from "nsh/test";
import {
  machineRefusal,
  machineRefusalText,
} from "../src/services/machine-refusal";
import { problemReason, problemText } from "../src/services/problem-text";

const refused = (code: string, params: Record<string, string>) =>
  new WireError("server", `the host's own words for ${code}`, { code, params });

/** The names as the client's lists would give them: two agents, two machines. */
const names = {
  agent: (id: string) =>
    id === "a-lab"
      ? { name: "LabClaude", machineId: "m-lab" }
      : id === "a-eta"
        ? { name: "Eta", machineId: "m-studio" }
        : undefined,
  machine: (id: string) =>
    id === "m-studio" ? "This computer" : id === "m-lab" ? "lab" : undefined,
};

test("a refusal is known by its code alone, and anything else is no refusal", () => {
  expect(
    machineRefusal(refused("machine_offline", { machineId: "m-lab" })),
  ).toEqual({ code: "machine_offline", machineId: "m-lab" });
  expect(machineRefusal(refused("other", {}))).toBeUndefined();
  expect(machineRefusal(new Error("machine not connected"))).toBeUndefined();
  // What the host left out is left out, not invented.
  expect(machineRefusal(refused("runtime_not_on_machine", {}))).toEqual({
    code: "runtime_not_on_machine",
    runtime: undefined,
    machineId: undefined,
  });
});

test("an agent on another machine is said with its name and where it runs, as the client knows it", () => {
  const problem = refused("agent_other_machine", {
    agentId: "a-lab",
    machineId: "m-lab",
  });
  expect(machineRefusalText(problem, names)).toBe(
    "LabClaude runs on lab, not on the project's machine.",
  );
  // Without the lists, the host's machine is named if it can be; else it is another machine.
  expect(machineRefusalText(problem, { machine: names.machine })).toBe(
    "That agent runs on another machine than the project.",
  );
  expect(machineRefusalText(problem, { agent: names.agent })).toBe(
    "LabClaude runs on another machine than the project.",
  );
  expect(machineRefusalText(problem)).toBe(
    "That agent runs on another machine than the project.",
  );
  // An agent on this computer, with the host naming no machine: still where it runs.
  expect(
    machineRefusalText(
      refused("agent_other_machine", { agentId: "a-eta" }),
      names,
    ),
  ).toBe("Eta runs on This computer, not on the project's machine.");
});

test("a machine that is not connected is named, or is that machine; the runtime is never a code", () => {
  const offline = refused("machine_offline", { machineId: "m-lab" });
  expect(machineRefusalText(offline, names)).toBe(
    "lab isn't connected. Try again once it is.",
  );
  expect(machineRefusalText(offline)).toBe(
    "That machine isn't connected. Try again once it is.",
  );
  const runtime = refused("runtime_not_on_machine", {
    runtime: "eta",
    machineId: "m-lab",
  });
  expect(machineRefusalText(runtime, names)).toBe(
    "eta (built-in) can't run on lab. Choose a CLI installed there.",
  );
  expect(
    machineRefusalText(
      refused("runtime_not_on_machine", { runtime: "codex" }),
      names,
    ),
  ).toBe("Codex can't run on that machine. Choose a CLI installed there.");
});

test("problemText says a refusal before it would say the host is away, and keeps the host's words as the detail", () => {
  // The host's own words could pass for the connection's; the code says what it is.
  const problem = refused("machine_offline", { machineId: "m-lab" });
  expect(problemText(problem, names)).toBe(
    "lab isn't connected. Try again once it is.",
  );
  expect(problemText(problem)).toBe(
    "That machine isn't connected. Try again once it is.",
  );
  expect(problemReason(problem, names)).toBe(
    "lab isn't connected. Try again once it is.",
  );
});
