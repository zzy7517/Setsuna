import type { Layout } from "../../src/components";
import { mount, signal, Text, View, windowSize } from "nsh";
import {
  ActionItem,
  ActionMenu,
  ActionSub,
  Screen,
} from "../../src/components";

// A menu with a submenu (DESIGN §11): at the root one row reads as the answer ("Sort  Newest ›"),
// and opens its options as a page in place, under a back header, in a sheet and a popover; where
// NSH's `Menu` draws the menu they open beside the row. "Chose" says what was chosen.
function layoutOf(width: number): Layout {
  return width < 600 ? "phone" : width < 1200 ? "tablet" : "desktop";
}

function Fixture() {
  const chosen = signal("nothing");
  const sort = signal("Newest");
  const layout = () => layoutOf(windowSize().width);
  return (
    <Screen.Provider value={layout}>
      <View style={{ flex: 1, padding: 16, gap: 16 }}>
        <Text>{`Chose ${chosen()}`}</Text>
        <View style={{ flexDirection: "row", gap: 16 }}>
          <ActionMenu label="Views" sheetTitle="View">
            <ActionItem label="Rename" onSelect={() => chosen.set("Rename")} />
            <ActionSub id="sort" label="Sort" value={sort}>
              <ActionItem
                label="Newest"
                checked={sort() === "Newest"}
                onSelect={() => {
                  sort.set("Newest");
                  chosen.set("Newest");
                }}
              />
              <ActionItem
                label="Oldest"
                checked={sort() === "Oldest"}
                onSelect={() => {
                  sort.set("Oldest");
                  chosen.set("Oldest");
                }}
              />
            </ActionSub>
            <ActionItem label="Delete" onSelect={() => chosen.set("Delete")} />
          </ActionMenu>
        </View>
      </View>
    </Screen.Provider>
  );
}

mount(Fixture);
