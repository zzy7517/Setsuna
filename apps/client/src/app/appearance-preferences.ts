import type { PaletteId } from "../components/palettes";
import type { ChatWidth, Theme } from "../pages/settings/appearance";
import { setColorScheme, signal, Storage } from "nsh";
import { paletteIds } from "../components/palettes";
import { isLocalId } from "../components/local-themes";
const themeKey = "eta.appearance";

const chatWidthKey = "eta.chat.width";

/** The chat width, shared so the task page's column follows the same setting. */
export const chatWidthPreference = signal<ChatWidth>("standard");
/** The desktop sidebar folded to its icon rail. The standard chat width draws one step in then. */
export const desktopSidebarCollapsed = signal(false);

const chatWidths = ["extra-narrow", "compact", "wide", "standard"] as const;

function storedChatWidth(stored: string | null): ChatWidth | undefined {
  return chatWidths.find((width) => width === stored);
}

let chatWidthLoaded = false;

/** Read the saved chat width once. The settings page writes the same signal. */
export function ensureChatWidth(): void {
  if (chatWidthLoaded) return;
  chatWidthLoaded = true;
  void Storage.getItem(chatWidthKey)
    .then((stored) => {
      const width = storedChatWidth(stored);
      if (width) chatWidthPreference.set(width);
    })
    .catch(() => {});
}

const chatRailKey = "eta.chat.rail";

const fontsKey = "eta.appearance.fonts";

const paletteKey = "eta.appearance.palette";

export function createAppearancePreferences() {
  const theme = signal<Theme>("system");
  const chatRail = signal(false);
  const paletteId = signal<PaletteId>("default");
  void Storage.getItem(paletteKey)
    .then((stored) => {
      // A theme of the user's own is kept by its id; which one that is, the device says later.
      if (stored && isLocalId(stored)) paletteId.set(stored);
      else if (paletteIds.some((candidate) => candidate === stored))
        paletteId.set(stored as (typeof paletteIds)[number]);
    })
    .catch(() => {});
  function changePalette(next: PaletteId) {
    paletteId.set(next);
    void Storage.setItem(paletteKey, next).catch(() => {});
  }
  const fonts = signal({ interface: "", mono: "" });
  void Storage.getItem(chatRailKey)
    .then((value) => chatRail.set(value === "true"))
    .catch(() => {});
  void Storage.getItem(fontsKey)
    .then((value) => {
      if (!value) return;
      const saved = JSON.parse(value);
      if (typeof saved.interface === "string" && typeof saved.mono === "string")
        fonts.set({
          interface: saved.interface.slice(0, 100),
          mono: saved.mono.slice(0, 100),
        });
    })
    .catch(() => {});
  function changeChatRail(next: boolean) {
    chatRail.set(next);
    void Storage.setItem(chatRailKey, String(next)).catch(() => {});
  }
  function changeFonts(next: { interface: string; mono: string }) {
    const normalized = {
      interface: next.interface.slice(0, 100),
      mono: next.mono.slice(0, 100),
    };
    fonts.set(normalized);
    void Storage.setItem(fontsKey, JSON.stringify(normalized)).catch(() => {});
  }
  ensureChatWidth();
  function changeChatWidth(width: ChatWidth) {
    chatWidthPreference.set(width);
    void Storage.setItem(chatWidthKey, width).catch(() => {});
  }
  void Storage.getItem(themeKey)
    .then((stored) => {
      if (stored === "dark" || stored === "light") {
        theme.set(stored);
        setColorScheme(stored);
      }
    })
    .catch(() => {});
  function changeTheme(next: Theme) {
    theme.set(next);
    setColorScheme(next);
    void Storage.setItem(themeKey, next).catch(() => {});
  }
  return {
    theme,
    fonts,
    chatWidth: chatWidthPreference,
    chatRail,
    paletteId,
    changeTheme,
    changePalette,
    changeFonts,
    changeChatWidth,
    changeChatRail,
  };
}
