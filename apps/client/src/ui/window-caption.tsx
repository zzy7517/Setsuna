import { cleanup, platform, View } from "nsh";
import { currentWindow } from "nsh/desktop";
import { colors, Palette, row } from "../components/theme";
import {
  captionButton,
  captionControls,
  captionStyle,
  Skin,
  titleInk,
} from "../components/window-style";
import { control, icon, space, weight } from "../components/tokens";
import { useText } from "../i18n";
import { Button } from "./button";
import { Icon, Label } from "./text";

/** Only mounted for classic windows. Keep real system buttons and their hit targets on
 * desktops; in the browser the two controls open search and Appearance. */
export function WindowCaption(props: {
  title: string;
  workspace?: boolean;
  onClose?: () => void;
  onSearch?: () => void;
  onAppearance?: () => void;
}) {
  const skin = Skin();
  const c = colors();
  const text = useText();
  const native =
    props.workspace && ["macos", "linux", "windows"].includes(platform.os);
  const win = native ? currentWindow() : undefined;
  if (win) {
    win.set({ titleBar: { style: "hidden", height: control.lg } });
    cleanup(() => win.set({ titleBar: { style: "default" } }));
  }
  const caption = () => ({ ...c(), ink: titleInk });
  const controls = () => captionControls(skin(), c(), !!props.onClose);
  return (
    <View
      testID="window-caption"
      desktop={{ windowDrag: !!win }}
      style={{
        ...row,
        ...captionStyle(skin()),
        flexShrink: 0,
        height: Math.max(control.lg, win?.titleBar().height ?? 0),
        paddingLeft: (win?.titleBar().left ?? 0) + space[8],
        paddingRight: (win?.titleBar().right ?? 0) + space[4],
        gap: space[4],
      }}
    >
      <Palette.Provider value={caption}>
        <Icon name="appWindow" size={icon.md} />
        <Label
          variant="small"
          lines={1}
          weight={weight.strong}
          style={{ flex: 1 }}
        >
          {props.title}
        </Label>
      </Palette.Provider>
      <Palette.Provider value={controls}>
        <If when={props.onSearch}>
          <Button
            label={text("search")}
            tooltip={text("search")}
            labelTone="buttonInk"
            icon="search"
            iconOnly
            tone="ghost"
            size={control.sm}
            style={captionButton(skin(), false)}
            onPress={() => props.onSearch?.()}
          />
        </If>
        <If when={props.onAppearance}>
          <Button
            label={text("appearance")}
            tooltip={text("appearance")}
            labelTone="buttonInk"
            icon="palette"
            iconOnly
            tone="ghost"
            size={control.sm}
            style={captionButton(skin(), false)}
            onPress={() => props.onAppearance?.()}
          />
        </If>
        <If when={props.onClose}>
          <Button
            label={text("close")}
            tooltip={text("close")}
            labelTone="buttonInk"
            icon="close"
            iconOnly
            tone="ghost"
            exit
            size={control.sm}
            style={captionButton(skin(), true)}
            onPress={() => props.onClose?.()}
          />
        </If>
      </Palette.Provider>
    </View>
  );
}
