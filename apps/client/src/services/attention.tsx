import type { ConversationSummary, InboxItemView } from "@eta/client-contracts";
import { cleanup, effect, lifecycle, Notifications, platform } from "nsh";
import { currentWindow } from "nsh/desktop";
import { Head } from "nsh/web";
import { uiText } from "../i18n";
import { playChime } from "./chime";
import { useHost } from "./host";
import { draftFocus, inboxOpenUnread, inboxTrail } from "./inbox-trail";
import { NotificationPreferences } from "./notification-preferences";
import { chatUnreadTotal, formatUnread } from "./unread";

/**
 * What nsh offers the app, checked against its types before this was written:
 *
 * - `Notifications.permission` / `requestPermission` / `show` / `close` / `on("press")` /
 *   `setBadge`. Banners exist on the signed desktop bundles, iOS, Android and the web (a page
 *   has to be granted, and Android's browser only shows them from a service worker, which the
 *   bridge already skips). `setBadge` draws on the macOS Dock, the Windows taskbar, an
 *   installed web app, and the iOS home screen once notifications are allowed. Android has no
 *   count. Elsewhere the call does nothing. Each rejects with `ERR_ACCESS_DENIED` without the
 *   `notifications` capability, and with `ERR_FEATURE_UNAVAILABLE_ON_PLATFORM` where the build
 *   shows none (the terminal, an unsigned macOS bundle).
 * - The title is a desktop window's: `WindowRef.set({ title })` from `currentWindow()`. Only a
 *   desktop has a window: on the web, a phone, a pad and in a terminal `currentWindow()`
 *   throws. A web page's title is its document's, set by a `<Head>` (`nsh/web`). A phone and
 *   a pad have no title.
 * - A chime is `Sound.load` of a short clip, then `play`. `Sound.available` is false where
 *   nothing plays audio.
 *
 * Anything a platform refuses is ignored. A missing capability or an unsupported call must not
 * surface as an error.
 */

const appName = "Yuki";

/** Where the title goes on a platform: a desktop's window, a web page's document, or nowhere. */
export function titleSurface(os: string): "window" | "page" | "none" {
  if (os === "macos" || os === "windows" || os === "linux") return "window";
  return os === "web" ? "page" : "none";
}

/** The window this renders in, where there is one to title. */
function ownWindow() {
  if (titleSurface(platform.os) !== "window") return undefined;
  try {
    return currentWindow();
  } catch {
    // A desktop's system with no window of its own: a terminal.
    return undefined;
  }
}

function quietly(work: () => unknown) {
  try {
    void Promise.resolve(work()).catch(() => {});
  } catch {
    // This platform has no such call.
  }
}

/** The document or window title: the unread count while the app is not in front. */
export function attentionTitle(active: boolean, total: number): string {
  const badge = formatUnread(total);
  return !active && badge ? `(${badge}) ${appName}` : appName;
}

function raise(id: string, title: string, body: string) {
  const text = body.trim() || uiText("newReply");
  quietly(() =>
    Notifications.show({
      id,
      title,
      body: text,
      silent: true,
    }),
  );
}

/**
 * Banners, the chime, the icon badge and the window title for replies that finish while the
 * person is not looking. Mounted once for the workspace. The first snapshot is history, not
 * news. A muted chat still counts, and does not banner or chime.
 */
const inboxAlert = new Set(["question", "failed", "review"]);

export function Attention(props: {
  onOpenConversation: (id: string) => void;
  onOpenTask: (id: string) => void;
}) {
  const host = useHost();
  const notes = NotificationPreferences();
  const window = ownWindow();
  const unread = () =>
    chatUnreadTotal(host.conversations()) +
    inboxOpenUnread(host.list<InboxItemView>("inbox", "items"));
  const title = () => attentionTitle(lifecycle() === "active", unread());
  try {
    cleanup(
      Notifications.on("press", ({ id }) => {
        if (id.startsWith("chat:")) {
          props.onOpenConversation(id.slice("chat:".length));
          return;
        }
        if (!id.startsWith("inbox:")) return;
        const item = host
          .list<InboxItemView>("inbox", "items")
          .find((row) => row.id === id.slice("inbox:".length));
        if (!item) return;
        if (item.kind === "draft" && item.conversationId) {
          draftFocus.set(item.messageId);
          props.onOpenConversation(item.conversationId);
          return;
        }
        if (item.taskId) {
          inboxTrail.set([item.taskId]);
          props.onOpenTask(item.taskId);
        }
      }),
    );
  } catch {
    // No banners on this build.
  }
  let origin = "";
  const seen = new Map<string, number>();
  const seenInbox = new Map<string, string>();
  let baselined = false;
  effect(() => {
    const active = lifecycle() === "active";
    const rows = host.conversations();
    const items = host.list<InboxItemView>("inbox", "items");
    const total = unread();
    const text = title();
    if (window) quietly(() => window.set({ title: text }));
    const badgeOn = notes.badge();
    quietly(() => Notifications.setBadge(badgeOn ? total : 0));
    if (host.state().status !== "open") return;
    const nextOrigin = host.address()?.origin ?? "";
    if (nextOrigin !== origin) {
      origin = nextOrigin;
      seen.clear();
      seenInbox.clear();
      baselined = false;
    }
    if (!baselined) {
      for (const row of rows) seen.set(row.id, row.unread);
      for (const item of items) seenInbox.set(item.id, stamp(item));
      baselined = true;
      return;
    }
    const system = notes.system();
    const sound = notes.sound();
    let chime = false;
    for (const row of rows) announce(row, active, system, sound);
    for (const item of items) announceInbox(item, active, system, sound);
    if (chime) playChime();

    function announce(
      row: ConversationSummary,
      inFront: boolean,
      banners: boolean,
      chimes: boolean,
    ) {
      const before = seen.get(row.id) ?? 0;
      seen.set(row.id, row.unread);
      if (row.archived || inFront || row.unread <= before) return;
      if (notes.muted(row.id)) return;
      if (banners) raise(`chat:${row.id}`, row.name, row.preview);
      if (chimes) chime = true;
    }

    function announceInbox(
      item: InboxItemView,
      inFront: boolean,
      banners: boolean,
      chimes: boolean,
    ) {
      const before = seenInbox.get(item.id);
      const next = stamp(item);
      seenInbox.set(item.id, next);
      const waiting =
        item.unread &&
        !item.archived &&
        (item.snoozeUntil === null || item.snoozeUntil <= Date.now());
      if (!waiting || inFront || before === next) return;
      if (!inboxAlert.has(item.kind)) return;
      const title =
        item.number == null ? item.title : `#${item.number} ${item.title}`;
      if (banners) raise(`inbox:${item.id}`, title, item.detail);
      if (chimes) chime = true;
    }
  });
  // A web page has no window: its title is the document's.
  return titleSurface(platform.os) === "page" ? <Head title={title()} /> : null;
}

function stamp(item: InboxItemView): string {
  return `${item.unread ? 1 : 0}:${item.archived ? 1 : 0}:${item.kind}:${item.at}:${item.snoozeUntil ?? ""}`;
}
