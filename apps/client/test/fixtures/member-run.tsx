import type {
  AgentMessage,
  MessageView,
  ViewMessageRow,
} from "@eta/client-contracts";
import { Button, palette, Palette } from "../../src/components";
import { MemberRun } from "../../src/pages/chat/run/member-run";
import { createHost, Host } from "../../src/services/host";
import { colorScheme, mount, signal, View, windowSize } from "nsh";

const at = Date.UTC(2026, 10, 21, 9, 30);
/** What the turn before the reply's said; what the run at work is streaming. */
const earlier = "Here is what I found: baseUrl lacks /v1.";
const streaming = "The key is in the environment.";

function row(seq: number, message: Record<string, unknown>): ViewMessageRow {
  return {
    entryId: `e${seq}`,
    seq,
    at: at + seq,
    message: { timestamp: at + seq, ...message } as unknown as AgentMessage,
  };
}

/** The member's session: the turn before, and the one at work, still streaming. */
const rows = [
  row(1, { role: "user", content: "Why does the model return 401?" }),
  row(2, { role: "assistant", content: [{ type: "text", text: earlier }] }),
];

function reply(
  id: string,
  status: MessageView["status"],
  data: Record<string, unknown>,
): MessageView {
  return {
    id,
    conversationId: "group",
    seq: 2,
    kind: "message",
    author: "agent",
    agentId: "ada",
    text: "",
    thinking: "",
    status,
    revision: 1,
    mentions: [],
    rootMessageId: null,
    replyToId: null,
    data,
    createdAt: at,
    updatedAt: at,
  };
}

function Fixture() {
  const host = createHost();
  host.address.set({ origin: "http://example.invalid" });
  host.call = async <T,>() => undefined as T;
  /** The reply the panel reads: the one at work, then the one queued behind it. */
  const shown = signal<MessageView>(reply("ada-1", "working", { runFrom: 0 }));
  host.state.update((state) => ({
    ...state,
    status: "open",
    targets: {
      agents: {
        version: 1,
        revisions: {},
        sections: { list: [{ id: "ada", name: "Ada" }] },
      },
      "sessions.s-ada": {
        version: 1,
        revisions: {},
        sections: {
          transcript: { messages: rows },
          core: {
            session: "s-ada",
            running: true,
            streaming: {
              role: "assistant",
              content: [{ type: "text", text: streaming }],
              timestamp: at + 3,
            },
          },
        },
      },
    },
  }));
  return (
    <Palette.Provider value={() => palette(colorScheme())}>
      <Host.Provider value={host}>
        <View style={{ flex: 1 }}>
          <MemberRun
            session="s-ada"
            agentId="ada"
            phone={windowSize().width < 600}
            reply={shown()}
            onClose={() => {}}
          />
          <Button
            label="Queue behind"
            onPress={() => shown.set(reply("ada-2", "queued", {}))}
          />
          <Button
            label="Begin"
            // Its turn has come and the runtime has taken the briefing: the row says where
            // the run starts.
            onPress={() => shown.set(reply("ada-2", "working", { runFrom: 2 }))}
          />
        </View>
      </Host.Provider>
    </Palette.Provider>
  );
}
mount(Fixture);
