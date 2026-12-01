import { mount, signal, Text, View } from "nsh";
import { Button } from "../../src/components";
import { EmptyState } from "../../src/components/empty-state";
import { Empty } from "../../src/ui";

// An empty state in the look without art (`quiet`), at each size, and what a failure keeps there.
// The buttons at the top choose what the regions hold: nothing (two ways out are offered, one is
// drawn), a failure with its raw problem, or the look with art for comparison.
function Fixture() {
  const mode = signal<"empty" | "failed" | "art">("empty");
  const presses = signal(0);
  const count = () => presses.set(presses() + 1);
  const actions = [
    { label: "First way out", onPress: count },
    { label: "Second way out", onPress: count },
  ];
  const failure = () => ({
    title: "Notes didn't load",
    description: "The host didn't answer in time.",
    retry: count,
    problem: new TypeError("ECONNREFUSED 127.0.0.1:8787"),
  });
  return (
    <View style={{ flex: 1 }}>
      <View style={{ flexDirection: "row" }}>
        <Button label="Set empty" onPress={() => mode.set("empty")} />
        <Button label="Set failed" onPress={() => mode.set("failed")} />
        <Button label="Set art" onPress={() => mode.set("art")} />
        <Text>{`presses:${presses()}`}</Text>
      </View>
      <View style={{ flexDirection: "row", flex: 1 }}>
        <View style={{ flex: 1 }}>
          <EmptyState
            testID="page"
            size="page"
            quiet={mode() !== "art"}
            status={mode() === "failed" ? "error" : "empty"}
            loading={null}
            error={failure()}
            empty={{
              art: "book",
              title: "No notes yet",
              description: "Make one; each note keeps its own history.",
              actions,
            }}
          />
        </View>
        <View style={{ flex: 1, padding: 16, gap: 16 }}>
          <EmptyState
            testID="card"
            size="card"
            quiet
            status="empty"
            loading={null}
            error={null}
            empty={{
              title: "No sources yet",
              description: "Add one so agents have a model.",
              actions,
            }}
          />
          <EmptyState
            testID="row"
            size="row"
            quiet
            status={mode() === "failed" ? "error" : "empty"}
            loading={null}
            error={failure()}
            empty={{ title: "No hosts yet", actions }}
          />
          <View style={{ height: 160, position: "relative" }}>
            <Empty
              testID="bare"
              title="Nothing here"
              description="It fills in once it is connected"
            >
              <Text>One button at most</Text>
            </Empty>
          </View>
        </View>
      </View>
    </View>
  );
}

mount(() => <Fixture />);
