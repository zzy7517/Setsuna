# Vendored and ported code

Setsuna stands on two open-source projects. This file says what came from where, under which
licence, and what was changed. It is the record the MIT licence asks for: keep it with the code.

## oar — botiverse/oar, Apache-2.0

Not vendored: a dependency (`@botiverse/oar`, pinned to `0.136.0`, the version eta pins). Every
agent runs through it — it starts the coding CLI (Claude Code, Codex, Pi, …), feeds it the
conversation and reports what it did as events. Setsuna's host has no agent loop of its own.

## nsh — longbridge/nsh, Apache-2.0

Not vendored either: the client is an nsh application, built with the nsh CLI (`0.7.1`, the
version eta's client is built with). On Linux x64 a new checkout has it fetched from its release
into `.tools/` and checked against a pinned checksum (`scripts/nsh.mjs`); elsewhere it is
installed as nsh's own instructions say.

## eta — 0xfe-project/eta, MIT

At commit `08321658484692973656d3d18500a3b4f0497a10`. Its licence text is kept whole in
`scripts/vendor/eta-LICENSE`:

> MIT License
>
> Copyright (c) 2026 eta contributors
>
> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
> associated documentation files (the "Software"), to deal in the Software without restriction,
> including without limitation the rights to use, copy, modify, merge, publish, distribute,
> sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or
> substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING
> BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
> NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
> DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

What Setsuna took from eta is its **protocol and its client**: the wire a page speaks with a host,
the shapes they exchange, and the nsh application that draws them. eta's server (its kernel, its
agent loop, its storage, Captain, plugins and providers) was not taken; the host here is written on
Node and runs agents through oar. Its **task board** is the one part of the server that was ported,
and only as far as the hand reaches: tasks are made, moved, linked, written to and put away, and
nothing runs them yet.

### Copied without a change

- `packages/client-contracts` ← eta's `packages/client-contracts`: byte for byte, tests included.
- `packages/client-wire-proto` ← `packages/client-wire-proto`: byte for byte.
- `packages/places` ← `packages/eta-places`: byte for byte; only the directory is renamed.
- `dprint.json` ← `dprint.json`: so the client keeps eta's formatting.
- `scripts/vendor/` ← eta's `scripts/client-icons.ts`, `scripts/nsh-client.ts` and `LICENSE`: the
  originals, kept beside the Node ports for reference (`ETA_COMMIT` names the commit).

### The client: `apps/client` ← eta's `apps/client`

eta's nsh client in its entirety (source, tests, assets), changed as follows. Every file not
named here is as it is in eta at the commit above.

**Made Setsuna's**

- `nsh.json`: the app's name (`Setsuna`), its id (`dev.setsuna.client`), its icons, and the three
  camera and local-network strings that name the app. The `eta` URL scheme, the capability lists and the names of the
  process variables are eta's still (see "Not changed" below).
- `package.json`: `@setsuna/client`; the scripts call `scripts/nsh.mjs` instead of eta's
  `scripts/nsh-client.ts` (which needs bun); the lint, template and publish scripts were dropped.
- `src/product.ts` (new): the product's name, where the interface says it.
- `App.tsx` and `src/services/random-uuid.ts` (new): as the app starts, `crypto.randomUUID` is
  made where the page has none. A page opened over plain http at an address that is not loopback
  (a host on the LAN) is not a secure context, and there a message could not be sent at all.
- `assets/Setsuna-Logo.svg` (new) and the icon `scripts/client-assets.mjs` writes from it; eta's
  `assets/Eta-Logo.{ico,png,svg}` were removed.
- The word "Eta" as the name of the app in the user's hand, in the message catalogs:
  `src/i18n/index.ts`, `src/i18n/messages/{artifacts,chat,connection,onboarding,machines,updates}.ts`,
  and where the client said it in code: `src/pages/tasks/{creator,activity}.tsx`, where what the
  host writes on a task's timeline by itself (a status it gave a parent, an archive, a block) is
  the app's doing, under its own name. What names eta's own host software, its files and its
  services (`eta-host`, the daemon a machine installs, `~/.eta/…`, the token plan, the gateway) is
  left as it was.
- Tests that pin those words: `test/flatpak.test.tsx`, `test/sidebar-alignment.test.tsx`,
  `test/host-update.test.tsx`, `test/machines-remove.test.tsx`, `test/member-inspect.test.tsx`,
  `test/task-creator.test.ts`, `test/task-thread.test.tsx`.

**Ships no font.** eta's client is drawn in a face it ships: three `AKRDWGSCNFM-*.woff2` files
(19 MB — Cascadia Code's Latin, Nerd Font's icons and Alibaba PuHuiTi's Chinese, merged). None of
it is in this repository: PuHuiTi is under Alibaba's own legal notice, which is not the OFL and
does not grant redistributing it. The app is drawn in the system's fonts instead, and the three
files were most of what a page waited for before anything showed.

- `src/components/theme.ts`: the font imports are gone; `systemFont` there (a monospace stack, then
  the system's Chinese face) is the one place a shipped face goes first. Its comment says how.
- `assets/`: `AKRDWGSCNFM-{Regular,Light,Bold}.woff2` and their three notices, `InterVariable.woff2`
  and `Inter-OFL.txt` were removed.
- `src/pages/chat/widgets/widget.tsx`: the font imports and the loop that sent their bytes to an
  embedded widget; the frame is drawn in the system's fonts, as the app is.
- `src/components/index.ts`: `appFont` went with the face.
- `src/pages/settings/appearance.tsx`, `src/i18n/index.ts`: the font fields' placeholders and hints
  name the system's font, not a shipped one.

**Shown only what the host serves.** A client that talks to an eta host still draws everything an
eta host offers; against Setsuna's host, what the host does not have leaves no empty place.

- `src/services/features.ts` (new): what the host serves, read from its `hello`. The inbox
  ("Pending") and the artifacts follow their own calls (`inbox.*`, `artifacts.*`), not `tasks.*`:
  a host may serve a task board that neither asks questions nor publishes files.
- `src/navigation/{routes.ts,sidebar.tsx,tablet-rail.tsx,phone-tabs.tsx}`, `src/pages/more.tsx`,
  `src/app/workspace.tsx`: the sections (Captain, Tasks, Routines, Plugins) by feature.
- `src/pages/chat/{conversation.tsx,conversation-panel.tsx,conversation-info.tsx,composer.tsx}`:
  the Tasks and Artifacts tabs and sections, and the attach button.
- `src/pages/settings/{overview.ts,navigation.tsx}`, `src/pages/settings/agents/form.ts`: the
  settings sections (Model services, Network, MCP servers, Plugins, External agents, Tasks,
  Update), and an agent's runtime list without eta's own runtime unless the host has it.
- `src/services/host.ts`, `src/pages/chat/artifacts/preview.tsx`,
  `src/pages/connection/{index.tsx,connection-errors.tsx,phone-form.tsx}` and
  `src/i18n/messages/connection.ts`: the host is called a host ("Connect to a host first."), and
  the first page's words are Setsuna's.

**One sentence of the board's.** `src/i18n/messages/tasks.ts`: the empty board no longer says that
an agent proposes a task in a conversation and gets to work once it is confirmed. On this host
nothing proposes or runs tasks yet; it says to make one with “New task”, that a task needs
somewhere to work (a conversation, or a parent task), and that every change to it is kept in its
timeline.

**Not changed, on purpose.** Each is a wire format or a stored key, and renaming one is a
migration, not a find and replace:

- the `eta` URL scheme (`eta://…` links between the apps) in `nsh.json`;
- the `eta.*` storage keys of the client (`eta.language.v1`, …);
- the header the phone app sends its token in (`X-Eta-Token`), which the host also reads;
- `icon.iconset/`, `dmg/` and `dmg.json`, which are still eta's artwork and names;
- the first-run and update flows of the native apps, which still name eta's host binary
  (`eta-host`, `eta-bootstrap`) and eta's release channel.

### Ported into the host (`apps/host`)

Rewritten in TypeScript on Node for a host without eta's kernel, with eta's decisions kept. Each
file's header says what it took.

- `src/pipe/*` (the socket, the registry, the ring, the pacer, the state sender) ←
  `packages/eta-server/src/{connection,registry,ring,pacer,state-sender}.ts` (`createConnection`,
  `serveWire`, `WireService`).
- `src/pipe/types.ts` ← the contracts of `packages/eta-plugin-sdk`.
- `src/access.ts` (the origin check, the token gate, the cookie) ←
  `packages/eta-server/src/access.ts`.
- `src/wire.ts` (`op`, `publish`, `Refusal`) ← `apps/eta/src/wire.ts`.
- `src/conversations/briefing.ts` ← `apps/eta/src/conversations/briefing.ts`.
- `src/conversations/views.ts` ← `apps/eta/src/conversations/views.ts`.
- `src/conversations/store.ts` ← the table shape and the reading rules of
  `apps/eta/src/conversations/{store,timeline}.ts`.
- `src/conversations/engine.ts` ← the rules of `apps/eta/src/conversations/engine.ts`
  (`judgeMention`, the wake budget); changed where its header says.
- `src/conversations/reply.ts` ← `runBlocks`, `splitReply` and `savedTools` of
  `@eta/client-contracts`.
- `src/sessions/fold.ts` ← the translator, `packages/eta-runtime-oar/src/translate.ts`.
- `src/sessions/index.ts` ← in its decisions, the oar delegate
  `packages/eta-runtime-oar/src/delegate.ts`.
- `src/sessions/context.ts` ← `packages/eta-server/src/session-context.ts`, the usage and turn-end
  cases of the translator, and `packages/eta-runtime-oar/src/claude-context.ts`.
- `src/sessions/failure.ts` ← in its turn, `describeFailure` of
  `packages/eta-core/src/kernel/failure.ts`.
- `src/runtimes.ts` (`effortFor`) ← `packages/eta-runtime-oar/src/models.ts`.
- `src/places.ts` ← on `@eta/places` (eta's package, whole).
- `src/machines.ts`, `src/product.ts` ← eta's views (`MachineView`, the product's op names), so a
  client lifted from eta needs no change to call them.
- `src/http.ts` (a built web client on the port) was written for Setsuna.

**The task board.** eta's board, by hand: each file's header says the same. Left out of all of it,
until the runner is ported: the run of a task (the hooks a change calls, the refusal to archive a
task with a run under way), the conversation's task cards and their drafts, attachments, Captain,
and eta's several machines. Left out with them, since nothing calls them until the agents' tools
are: `archived.ts` (what an agent is told of a task that was put away) and the board's `settle`
(the undoing of the blocks the system made itself). They come back with the tools.

- `src/settings.ts` ← the `SettingStore` of `apps/eta/src/settings/store.ts`: a key and a JSON
  value, in the same `setting` table the recent places are kept in; and several settings kept as
  one write (`transaction`), for the board's.
- `src/migrations/0002-tasks.sql` ← the tables `task`, `task_activity` and `task_dependency` as
  eta's migrations left them (`0009`, `0034`, `0039`, `0051`, `0052`, `0054`), without Captain's
  two columns and without the table of runs.
- `src/tasks/status.ts` ← `apps/eta/src/tasks/status.ts`, as it is but for one sentence on
  `workable`: nothing acts on it until the runner is ported.
- `src/tasks/graph.ts` ← `apps/eta/src/tasks/graph.ts`; a task's branch is
  `setsuna/task-<number>`, where eta's is `eta/task-<number>`.
- `src/tasks/store.ts` ← `apps/eta/src/tasks/store.ts`: the rows go through this host's `Store`
  (`store.ts`), not bun:sqlite; Captain's columns are gone; a task's run status and run start are
  null, since there are no runs; and what only a task card reads (`lastComment`) and writes
  (`annotate`) went with the cards, as did `lastStatusEntry` and the board's `find`, which only
  what is left out calls (the undoing of the system's own blocks, the agents' tools, the files).
- `src/tasks/assignee.ts` ← `apps/eta/src/tasks/assignee.ts`, without the refusal that is
  Captain's, reading the agents and the conversations through this host's classes.
- `src/tasks/archiver.ts` ← `apps/eta/src/tasks/archiver.ts`: the settings are kept through
  `src/settings.ts`; the look at startup and the hourly one can be left off for a test, which then
  hands in the time to read (`timer`, `now`, as `product.ts` and the tests' `World` pass them);
  and the four writes that keep the settings are one transaction (eta writes them one by one). A
  change of the settings puts away what is due under the new one at once, as in eta.
- `src/tasks/board.ts` ← `apps/eta/src/tasks/board.ts`, without what is left out above: the
  runner's hooks (`attach`, `start`, `stop`, `release`, `withdraw`, `pump`, `deliver`),
  `blockOnCancelled`, `runEvent`, `settle`, `runningIfArchived`, `setWorktree` (a run makes the
  worktree) and the runs a detail lists (`runs` is empty); the cards' `create`, which only an
  agent's tool calls, the drafts (`draft`, `confirmDraft`, `discardDraft`, `settleExpiredDrafts`)
  and the cards' refresh (`#adopted`); the attachments' hooks (`imagesUnseen`, `artifactPublished`,
  `artifactsChanged`). Three of Setsuna's own: a comment sent with files is refused ("this host
  takes no files with a comment") rather than kept without them; the news of a change waits until
  the outermost write is in, so nobody is told of a change that was rolled back (eta tells from
  inside its nested transactions); and after a write, every task whose page reads the changed one
  is told of it, whether or not its own status moved (`#readersOf`), where eta tells of a parent
  only when its status moved, so a parent's page that was open grew stale as its subtasks moved.
- `src/tasks/index.ts` ← `apps/eta/src/tasks/plugin.ts` and the `workspaceChooser` of
  `apps/eta/src/tasks/workspace.ts`: no cordis, so it is a class that registers on `wire.ts`
  (`Tasks`, made by `product.ts`); the actions of what is not here are not registered
  (`interrupt`, `rerun`, `usage`, `confirmDraft`, `discardDraft`, `attach`, `unattach`,
  `attachment`); whether a project is a git repository is asked of the git the host was given
  (`ProductDeps.git`, the one its clones run with; the machine's `git` unless a test says another)
  in a child process, not over a transport; and of the `workspaceChooser` only the half a user's
  task meets is here. A user's task is never refused its workspace, as in eta: what the call asks
  for is kept as said. The chooser's refusal of a worktree where there is no repository meets only
  an agent's proposal, and comes back with the agents' tools.

### Ported to Node

eta's scripts need bun; these do the same work in Node, for a checkout with pnpm alone:

- `scripts/nsh.mjs` ← `scripts/nsh-client.ts`: the pinned nsh CLI (`0.7.1`), run natively where it
  runs and in a container where the system's C library is older than nsh's Linux binary needs,
  fetched from nsh's release where its checksum is pinned here. The web target is what Setsuna
  uses; the staging eta's script does for native packages (icons by platform, signing,
  publishing) is not ported.
- `scripts/client-assets.mjs` ← `scripts/client-icons.ts` and the asset copies of
  `scripts/nsh-client.ts`: the icons `nsh.json` names, written from Setsuna's own logo.
