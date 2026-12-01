import type { Flavor, PaletteId } from "../../src/components/palettes";
import type { ChatWidth, Theme } from "../../src/pages/settings/appearance";
import { mount, signal, Storage, Text, View } from "nsh";
import { NotificationHost } from "../../src/components/notifications";
import { Appearance } from "../../src/pages/settings/appearance";
import { createHost, Host } from "../../src/services/host";
import {
  createPictureMode,
  PictureModes,
} from "../../src/services/picture-mode";

// Settings › Appearance over a host, with what it was told written out: the mode and the theme
// chosen (`Chosen:`), for the color modes' previews, the theme tiles, a theme of the user's own
// (the device's list, seeded through storage), and the theme file dialog. Storage `phone` draws
// the phone's page.

function Fixture(props: { phone: boolean }) {
  const host = createHost();
  host.state.update((state) => ({
    ...state,
    status: "open",
    targets: {
      ...state.targets,
      agents: { sections: { list: [] }, revisions: {}, version: 0 },
    },
  }));
  const theme = signal<Theme>("dark");
  const paletteId = signal<PaletteId>("default");
  const flavor = signal<Flavor>("mocha");
  const noop = () => {};
  return (
    <Host.Provider value={host}>
      <PictureModes.Provider value={createPictureMode()}>
        <View style={{ flex: 1 }}>
          <Text>{`Chosen: ${theme()} ${paletteId()} ${flavor()}`}</Text>
          <View style={{ width: props.phone ? 390 : 544, flex: 1 }}>
            <Appearance
              phone={props.phone}
              theme={theme()}
              onTheme={theme.set}
              paletteId={paletteId()}
              onPalette={paletteId.set}
              flavor={flavor()}
              onFlavor={flavor.set}
              chatWidth={"standard" as ChatWidth}
              onChatWidth={noop}
              chatRail={false}
              onChatRail={noop}
              onFonts={noop}
            />
          </View>
        </View>
        <NotificationHost />
      </PictureModes.Provider>
    </Host.Provider>
  );
}

void Storage.getItem("phone").then((phone) =>
  mount(() => <Fixture phone={phone === "1"} />),
);
