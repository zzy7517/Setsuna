import { WireError } from "@eta/client-contracts/wire";
import { uiText } from "../i18n";

/**
 * One of the third phase's refusals (`product.ts`), for what is asked of a machine other than
 * this computer: what the host named, by id, each possibly left out.
 */
export type MachineRefusal =
  | { code: "agent_other_machine"; agentId?: string; machineId?: string }
  | { code: "machine_offline"; machineId?: string }
  | { code: "runtime_not_on_machine"; runtime?: string; machineId?: string };

/** The refusal a failure is, or undefined for any other failure. */
export function machineRefusal(problem: unknown): MachineRefusal | undefined {
  const refused = problem instanceof WireError ? problem.problem : undefined;
  const params = refused?.params ?? {};
  const named = (key: string): string | undefined => {
    const value = params[key];
    return typeof value === "string" && value !== "" ? value : undefined;
  };
  switch (refused?.code) {
    case "agent_other_machine":
      return {
        code: "agent_other_machine",
        agentId: named("agentId"),
        machineId: named("machineId"),
      };
    case "machine_offline":
      return { code: "machine_offline", machineId: named("machineId") };
    case "runtime_not_on_machine":
      return {
        code: "runtime_not_on_machine",
        runtime: named("runtime"),
        machineId: named("machineId"),
      };
    default:
      return undefined;
  }
}

/** An agent as its refusal needs it: its name, and the machine it is on. */
export interface RefusalAgent {
  name: string;
  /** As the third phase counts it: this computer for an agent that says nothing. */
  machineId: string | undefined;
}

/**
 * Where a refusal finds the names it is said with: the client's own lists. Each gives what it
 * knows of an id, or nothing; a name not found is said generically.
 */
export interface RefusalNames {
  agent?: (id: string) => RefusalAgent | undefined;
  machine?: (id: string) => string | undefined;
}

/** What the known runtimes are called, for one the machine has not named itself. */
const runtimeLabels: Record<string, string> = {
  claude: "Claude Code",
  codex: "Codex",
  opencode: "OpenCode",
  pi: "Pi",
  antigravity: "Antigravity",
  grok: "Grok Build",
  qwen: "Qwen Code",
};

/** A runtime's name: eta's own as the interface calls it, a known CLI as its maker does. */
export function runtimeName(id: string): string {
  return id === "eta" ? uiText("etaBuiltIn") : (runtimeLabels[id] ?? id);
}

/**
 * The sentence for one of the third phase's refusals, in the user's words and with the names the
 * client's lists have (an agent, a machine); undefined for any other failure. The host's own
 * sentence for these is a diagnostic, as for every coded refusal.
 */
export function machineRefusalText(
  problem: unknown,
  names: RefusalNames = {},
): string | undefined {
  const refused = machineRefusal(problem);
  if (!refused) return undefined;
  switch (refused.code) {
    case "agent_other_machine": {
      const agent = refused.agentId
        ? names.agent?.(refused.agentId)
        : undefined;
      // Where the agent runs, as the client knows it (the agent's own machine); the host's
      // `machineId` says which machine it speaks of when the agent is not in the list.
      const machineId = agent?.machineId ?? refused.machineId;
      const machine = machineId ? names.machine?.(machineId) : undefined;
      if (agent && machine)
        return uiText("refusalAgentOnMachine", {
          agent: agent.name,
          machine,
        });
      if (agent) return uiText("refusalAgentElsewhere", { agent: agent.name });
      return uiText("refusalAgentUnknown");
    }
    case "machine_offline": {
      const machine = refused.machineId
        ? names.machine?.(refused.machineId)
        : undefined;
      return machine
        ? uiText("refusalMachineOffline", { machine })
        : uiText("refusalMachineOfflineUnknown");
    }
    case "runtime_not_on_machine": {
      const runtime = runtimeName(refused.runtime ?? "eta");
      const machine = refused.machineId
        ? names.machine?.(refused.machineId)
        : undefined;
      return machine
        ? uiText("refusalRuntimeNotOnMachine", { runtime, machine })
        : uiText("refusalRuntimeNotOnMachineUnknown", { runtime });
    }
  }
}
