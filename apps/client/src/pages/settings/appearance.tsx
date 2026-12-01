import type { JSX } from "nsh";
import type { LocalTheme } from "../../components/local-themes";
import type {
  BuiltInPaletteId,
  Flavor,
  PaletteId,
} from "../../components/palettes";
import { colorScheme, effect, signal, View } from "nsh";
import {
  ActionItem,
  ActionMenu,
  Button,
  colors,
  Field,
  Fonts,
  grow,
  Label,
  palette,
  row,
  SmoothScroll,
  textFaces,
  textStyle,
} from "../../components";
import { ElementPicking, pickerTarget } from "../../components/element-picker";
import {
  addLocalTheme,
  localId,
  localTheme,
  localThemes,
  removeLocalTheme,
  themeFile,
} from "../../components/local-themes";
import { flavors, ofSet, paletteIds } from "../../components/palettes";
import { showToast, undoMs } from "../../components/toast";
import { ToggleSwitch } from "../../components/toggle-switch";
import { control, icon, radius, space } from "../../components/tokens";
import {
  formatLocale,
  languageChoices,
  LanguageSettings,
  uiText,
  useText,
} from "../../i18n";
import { pictureModes, PictureModes } from "../../services/picture-mode";
import { Card, CopyButton, Modal, SectionHeader } from "../../ui";
import { pickThemeFile, rolesOf } from "./theme-file";
import { ModePreview } from "./theme-preview";

/** A choice's menu and a typed value, beside their label off phones. */
const menuWidth = 160;
const fieldWidth = 200;

const themeLabels = {
  system: "system",
  light: "light",
  dark: "dark",
} as const;
export type Theme = keyof typeof themeLabels;
const widthLabels = {
  "extra-narrow": "extraNarrow",
  compact: "narrow",
  standard: "standard",
  wide: "full",
} as const;
export type ChatWidth = keyof typeof widthLabels;
const paletteLabels = {
  default: "paletteDefault",
  catppuccin: "paletteCatppuccin",
  dracula: "paletteDracula",
  nord: "paletteNord",
  gruvbox: "paletteGruvbox",
  tokyoNight: "paletteTokyoNight",
  solarized: "paletteSolarized",
  rosePine: "paletteRosePine",
  one: "paletteOne",
} as const;
/** A theme tile's width: three of them, with their gaps, stand in a row of the theme card. */
const tileWidth = 124;
/** On a phone, two of them do. */
const phoneTileWidth = 156;
/** How tall the box holding an exported theme's file is, to scroll in. */
const fileBoxHeight = 160;
const flavorNames = {
  frappe: "Frappé",
  macchiato: "Macchiato",
  mocha: "Mocha",
} as const;

export interface AppearanceProps {
  theme: Theme;
  onTheme: (mode: Theme) => void;
  paletteId: PaletteId;
  onPalette: (id: PaletteId) => void;
  flavor: Flavor;
  onFlavor: (flavor: Flavor) => void;
  chatWidth: ChatWidth;
  onChatWidth: (width: ChatWidth) => void;
  chatRail: boolean;
  onChatRail: (on: boolean) => void;
  onFonts: (fonts: { interface: string; mono: string }) => void;
}

function AppearanceRow(props: {
  title: string;
  hint?: string;
  error?: string;
  stack?: boolean;
  phone: boolean;
  children?: JSX.Element;
}) {
  const c = colors();
  const picker = pickerTarget(
    "AppearanceRow",
    "apps/client/src/pages/settings/appearance.tsx",
  );
  return (
    <View
      {...picker}
      style={{
        ...(props.stack
          ? { gap: space[8] }
          : { ...row, gap: props.phone ? space[24] : space[16] }),
        minHeight: props.phone ? control.touch : space[40],
        paddingHorizontal: space[16],
        paddingVertical: space[8],
        flexShrink: 0,
        borderBottomWidth: 1,
        borderColor: c().border,
      }}
    >
      <View
        style={
          props.stack ? undefined : { flex: 1, minWidth: 0, gap: space[2] }
        }
      >
        <Label>{props.title}</Label>
        <If when={props.error}>
          <Label variant="small" tone="red">
            {props.error}
          </Label>
        </If>
        <If when={!props.error && props.hint}>
          <Label variant="small" tone="muted">
            {props.hint}
          </Label>
        </If>
      </View>
      {props.children}
    </View>
  );
}

/** A palette's ink, accents and canvas as small squares, to choose by sight. */
function Swatches(props: { colors: ReturnType<typeof palette> }) {
  return (
    <View style={{ ...row, gap: space[4] }}>
      <Each
        of={
          [
            props.colors.canvas,
            props.colors.ink,
            props.colors.blue,
            props.colors.green,
            props.colors.warning,
            props.colors.red,
          ] as const
        }
      >
        {(color) => (
          <View
            style={{
              width: space[12],
              height: space[12],
              borderRadius: radius.sm,
              borderWidth: 1,
              borderColor: props.colors.strong,
              backgroundColor: color(),
            }}
          />
        )}
      </Each>
    </View>
  );
}

function ChoiceRow<T extends string>(props: {
  title: string;
  hint?: string;
  phone: boolean;
  choices: readonly T[];
  value: T;
  name: (choice: T) => string;
  displayValue?: string;
  set: (choice: T) => void;
}) {
  return (
    <AppearanceRow
      title={props.title}
      hint={props.phone ? undefined : props.hint}
      phone={props.phone}
      stack={props.phone}
    >
      <View style={{ ...row, gap: space[8] }}>
        <ActionMenu
          label={props.title}
          value={props.displayValue ?? props.name(props.value)}
          triggerStyle={{
            width: props.phone ? "100%" : menuWidth,
            height: props.phone ? space[32] : space[24],
            paddingLeft: space[12],
            paddingRight: props.phone ? space[12] : space[8],
          }}
        >
          <Each of={props.choices}>
            {(option) => (
              <ActionItem
                label={props.name(option())}
                checked={option() === props.value}
                onSelect={() => props.set(option())}
              />
            )}
          </Each>
        </ActionMenu>
      </View>
    </AppearanceRow>
  );
}

function FontRow(props: {
  kind: "interface" | "mono";
  phone: boolean;
  onFonts: AppearanceProps["onFonts"];
}) {
  const text = useText();
  const c = colors();
  const type = textFaces();
  const fonts = Fonts();
  const name = () => fonts()[props.kind];
  const draft = signal(name());
  const invalid = signal(false);
  const mono = () => props.kind === "mono";
  const title = () => text(mono() ? "monoFont" : "interfaceFont");
  effect(() => draft.set(name()));

  function commit() {
    const value = draft().trim();
    if (!/^[\p{L}\p{N}\p{M} ._-]{0,64}$/u.test(value)) {
      invalid.set(true);
      return;
    }
    invalid.set(false);
    draft.set(value);
    if (value !== name()) props.onFonts({ ...fonts(), [props.kind]: value });
  }

  return (
    <AppearanceRow
      title={title()}
      hint={
        props.phone
          ? undefined
          : text(mono() ? "monoFontHint" : "interfaceFontHint")
      }
      error={invalid() ? text("invalidFont") : undefined}
      phone={props.phone}
      stack={props.phone}
    >
      <Field
        label={title()}
        placeholder={text(mono() ? "shippedMonoFont" : "shippedFont")}
        value={draft()}
        maxLength={128}
        onChange={(value) => {
          draft.set(value);
          invalid.set(false);
        }}
        onBlur={commit}
        onSubmit={commit}
        style={{
          width: props.phone ? "100%" : fieldWidth,
          height: props.phone ? space[32] : space[24],
          ...textStyle(type("small")),
          paddingHorizontal: space[12],
          paddingVertical: space[2],
          borderColor: invalid() ? c().red : c().strong,
        }}
      />
    </AppearanceRow>
  );
}

function ToggleRow(props: {
  title: string;
  hint?: string;
  checked: boolean;
  phone: boolean;
  set: (checked: boolean) => void;
}) {
  return (
    <AppearanceRow title={props.title} hint={props.hint} phone={props.phone}>
      <ToggleSwitch
        label={props.title}
        checked={props.checked}
        onChange={props.set}
      />
    </AppearanceRow>
  );
}

/** One theme to choose by its colors: its swatches and name in a tile, the chosen one with the
 * ink line; a theme of the user's own also has "Remove theme" at its end. */
function ThemeTile(props: {
  label: string;
  swatches: ReturnType<typeof palette>;
  selected: boolean;
  phone: boolean;
  removeLabel: string;
  /** What the theme lacks, said under its name ("Light only"). */
  note?: string;
  onPress: () => void;
  onRemove?: () => void;
}) {
  return (
    <Card
      selected={props.selected}
      padding={space[8]}
      accessibilityLabel={props.label}
      onPress={props.onPress}
      style={{
        width: props.phone ? phoneTileWidth : tileWidth,
        flexShrink: 0,
      }}
    >
      <View style={{ ...row, gap: space[8] }}>
        <View style={{ flex: 1, minWidth: 0, gap: space[4] }}>
          <Swatches colors={props.swatches} />
          <Label
            variant="small"
            lines={1}
            tone={props.selected ? "ink" : "mutedInk"}
          >
            {props.label}
          </Label>
          <If when={props.note}>
            {(note) => (
              <Label variant="caption" tone="muted" lines={1}>
                {note()}
              </Label>
            )}
          </If>
        </View>
        <If when={props.onRemove}>
          {(remove) => (
            <Button
              label={props.removeLabel}
              icon="close"
              iconOnly
              tone="ghost"
              size={control.sm}
              iconSize={icon.sm}
              labelTone="muted"
              onPress={remove()}
            />
          )}
        </If>
      </View>
    </Card>
  );
}

/** A section's title, outside its card, with what it offers at its right end. */
function AppearanceSection(props: {
  title: string;
  phone: boolean;
  children?: JSX.Element;
  actions?: JSX.Element;
}) {
  return (
    <>
      <SectionHeader title={props.title} phone={props.phone}>
        {props.actions}
      </SectionHeader>
      <View
        style={{
          marginHorizontal: space[16],
          marginTop: space[12],
          marginBottom: space[16],
        }}
      >
        {props.children}
      </View>
    </>
  );
}

/** A mode's name as a sentence says it: "Dark" on a tile, "dark" in a line (English only). */
const word = (label: string) =>
  formatLocale() === "zh-CN" ? label : label.toLowerCase();

/** `message` with its `{{name}}` places filled. */
function say(message: string, values: Record<string, string>) {
  return message.replace(
    /\{\{(\w+)\}\}/g,
    (_, name: string) => values[name] ?? "",
  );
}

export function Appearance(props: AppearanceProps & { phone: boolean }) {
  const text = useText();
  const language = LanguageSettings();
  const picker = ElementPicking();
  const pictures = PictureModes();
  /** The theme whose file is shown, to copy or send. */
  const exporting = signal<LocalTheme | undefined>(undefined);
  const phone = props.phone;
  const light = () => palette("light", props.paletteId, props.flavor);
  const dark = () => palette("dark", props.paletteId, props.flavor);
  const chosenLocal = () => localTheme(props.paletteId);
  /** The theme chosen now, as a file carries it: a user's own as it is, a built-in one read
   * back from what the app draws for it. */
  const chosenFile = (): LocalTheme =>
    chosenLocal() ?? {
      id: "local-export",
      name: text(paletteLabels[props.paletteId as BuiltInPaletteId]),
      light: rolesOf(light()),
      dark: rolesOf(dark()),
    };
  /** A theme with one set draws the other mode with it: said under its name, and in the open. */
  const oneSet = (theme: LocalTheme) =>
    theme.light && theme.dark
      ? undefined
      : theme.light
        ? {
            missing: word(text("dark")),
            have: word(text("light")),
            note: text("themeLightOnly"),
          }
        : {
            missing: word(text("light")),
            have: word(text("dark")),
            note: text("themeDarkOnly"),
          };
  async function importTheme() {
    const read = await pickThemeFile();
    if (read === undefined) return;
    if ("problem" in read) {
      showToast({
        title: text("themeImportNotTheme"),
        body: read.problem,
        tone: "red",
      });
      return;
    }
    // Chosen at once: the theme is on the list now, and the window shows what it reads like.
    props.onPalette(
      localId(
        addLocalTheme({
          ...read.theme,
          name: read.theme.name || text("themeImported"),
        }),
      ),
    );
  }
  function removeTheme(theme: LocalTheme) {
    removeLocalTheme(theme.id);
    if (props.paletteId === localId(theme)) props.onPalette("default");
    // Taken back until the toast goes: the theme is only a few colors, but they are the user's.
    showToast({
      title: say(text("themeRemovedToast"), { name: theme.name }),
      duration: undoMs,
      action: { label: uiText("undo"), onPress: () => addLocalTheme(theme) },
    });
  }
  const tiles = () => {
    const built = paletteIds.map((id) => (
      <ThemeTile
        label={text(paletteLabels[id])}
        swatches={palette("dark", id, props.flavor)}
        selected={props.paletteId === id}
        phone={phone}
        removeLabel={text("themeRemove")}
        onPress={() => props.onPalette(id)}
      />
    ));
    const own = localThemes().map((theme) => (
      <ThemeTile
        label={theme.name}
        swatches={ofSet(theme.dark ?? theme.light!, "dark")}
        selected={props.paletteId === localId(theme)}
        phone={phone}
        note={oneSet(theme)?.note}
        removeLabel={text("themeRemove")}
        onPress={() => props.onPalette(localId(theme))}
        onRemove={() => removeTheme(theme)}
      />
    ));
    return [...built, ...own];
  };
  return (
    <SmoothScroll style={grow} scrollbar={false}>
      <AppearanceSection title={text("colorMode")} phone={phone}>
        <View style={{ ...row, gap: space[12], alignItems: "stretch" }}>
          <ModePreview
            label={text("system")}
            selected={props.theme === "system"}
            colors={[light(), dark()]}
            onSelect={() => props.onTheme("system")}
          />
          <ModePreview
            label={text("light")}
            selected={props.theme === "light"}
            colors={[light()]}
            onSelect={() => props.onTheme("light")}
          />
          <ModePreview
            label={text("dark")}
            selected={props.theme === "dark"}
            colors={[dark()]}
            onSelect={() => props.onTheme("dark")}
          />
        </View>
      </AppearanceSection>
      <AppearanceSection
        title={text("theme")}
        phone={phone}
        actions={
          <View style={{ ...row, gap: space[4] }}>
            <Button
              label={text("themeImport")}
              icon="download"
              tone="ghost"
              size={control.sm}
              iconSize={icon.sm}
              onPress={() => void importTheme()}
            />
            <Button
              label={text("themeExport")}
              icon="external"
              tone="ghost"
              size={control.sm}
              iconSize={icon.sm}
              onPress={() => exporting.set(chosenFile())}
            />
          </View>
        }
      >
        <Card padding={space[12]}>
          <View
            style={{
              flexDirection: "row",
              flexWrap: "wrap",
              gap: space[8],
            }}
          >
            {tiles()}
          </View>
          <If when={chosenLocal()}>
            {(theme) => (
              <If when={oneSet(theme())}>
                {(one) => (
                  <Label
                    variant="small"
                    tone="muted"
                    style={{ marginTop: space[12] }}
                  >
                    {say(text("themeOneSet"), {
                      missing: one().missing,
                      have: one().have,
                    })}
                  </Label>
                )}
              </If>
            )}
          </If>
          <If when={props.paletteId === "catppuccin"}>
            <View style={{ ...row, gap: space[8], marginTop: space[12] }}>
              <Label style={{ flex: 1 }}>{text("flavor")}</Label>
              <ActionMenu
                label={text("flavor")}
                value={flavorNames[props.flavor]}
                triggerStyle={{
                  width: phone ? "100%" : menuWidth,
                  height: phone ? space[32] : space[24],
                  paddingLeft: space[12],
                  paddingRight: phone ? space[12] : space[8],
                }}
              >
                <Each of={flavors}>
                  {(name) => (
                    <ActionItem
                      label={flavorNames[name()]}
                      checked={name() === props.flavor}
                      onSelect={() => props.onFlavor(name())}
                    />
                  )}
                </Each>
              </ActionMenu>
            </View>
          </If>
        </Card>
      </AppearanceSection>
      <If when={language}>
        {(setting) => (
          <ChoiceRow
            title={text("language")}
            phone={phone}
            choices={languageChoices}
            value={setting().preference()}
            name={(choice) =>
              choice === "system"
                ? text("languageSystem")
                : choice === "zh"
                  ? "简体中文"
                  : "English"
            }
            displayValue={
              setting().language() === "en" ? "English" : "简体中文"
            }
            set={setting().set}
          />
        )}
      </If>
      <FontRow kind="interface" phone={phone} onFonts={props.onFonts} />
      <FontRow kind="mono" phone={phone} onFonts={props.onFonts} />
      <ChoiceRow
        title={text("chatWidth")}
        hint={text("chatWidthHint")}
        phone={phone}
        choices={["extra-narrow", "compact", "standard", "wide"] as const}
        value={props.chatWidth}
        name={(width) => text(widthLabels[width])}
        set={props.onChatWidth}
      />
      <ChoiceRow
        title={text("picturesInMessages")}
        hint={text("picturesInMessagesHint")}
        phone={phone}
        choices={pictureModes}
        value={pictures.mode()}
        name={(mode) =>
          text(mode === "compact" ? "picturesCompact" : "picturesExpanded")
        }
        set={pictures.set}
      />
      <ToggleRow
        title={text("conversationRail")}
        hint={phone ? undefined : text("conversationRailHint")}
        checked={props.chatRail}
        phone={phone}
        set={props.onChatRail}
      />
      <If when={picker}>
        {(setting) => (
          <ToggleRow
            title={text("elementPicker")}
            hint={text("elementPickerHint")}
            checked={setting().enabled()}
            phone={phone}
            set={setting().set}
          />
        )}
      </If>
      <If when={exporting()}>
        {(theme) => (
          <Modal
            title={text("themeExport")}
            phone={phone}
            sheet={phone}
            compact={!phone}
            dismissible
            onClose={() => exporting.set(undefined)}
          >
            <View style={{ gap: space[8], paddingTop: space[8] }}>
              <Label variant="small" tone="muted">
                {text("themeExportBody")}
              </Label>
              <Card
                surface="canvas"
                padding={space[8]}
                style={{ height: fileBoxHeight }}
              >
                <SmoothScroll scrollbar={false} style={grow}>
                  <Label variant="small" mono>
                    {themeFile(theme())}
                  </Label>
                </SmoothScroll>
              </Card>
              <View
                style={{ ...row, justifyContent: "flex-end", gap: space[8] }}
              >
                <CopyButton
                  label={uiText("copy")}
                  value={() => themeFile(theme())}
                />
              </View>
            </View>
          </Modal>
        )}
      </If>
    </SmoothScroll>
  );
}
