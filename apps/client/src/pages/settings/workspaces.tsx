/*
 * Settings' Workspaces section: the rules the user switches on, every worktree the host knows of
 * and why it is kept, and what the last looks did.
 *
 * Nothing here decides anything. What a worktree holds is the host's (`workspaces.scan` reads it);
 * what would happen to it is one verdict per worktree, decided in one place (`tasks/cleanup.ts`)
 * and drawn as a sentence (`components/workspace-text.ts`); and what does happen is the host
 * reading it again before it goes. So a page that says "this goes at the next look" is saying what
 * the run will do, not what it hopes.
 */
import type {
  WorkspaceCleanupSettings,
  WorkspaceSections,
  WorkspaceView,
} from "@eta/client-contracts";
import {
  DEFAULT_WORKSPACE_CLEANUP_SETTINGS,
  IDLE_DAYS,
  MERGED_DAYS,
} from "@eta/client-contracts";
import { signal, View } from "nsh";
import {
  ActionItem,
  ActionMenu,
  Button,
  colors,
  grow,
  Label,
  row,
  SmoothScroll,
} from "../../components";
import { EmptyState } from "../../components/empty-state";
import { ToggleSwitch } from "../../components/toggle-switch";
import { control, space } from "../../components/tokens";
import { WorkspaceRemoveDialog } from "./workspace-remove-dialog";
import { factsText, verdictText } from "../../components/workspace-text";
import { formatLocale, uiText } from "../../i18n";
import { useHost } from "../../services/host";
import { emptyStyle, SectionHeader } from "./section";

/** The day menus' width: as wide as "30 days" and its chevron. */
const daysWidth = 108;

export function WorkspaceSettings(props: { phone?: boolean }) {
  const host = useHost();
  const c = colors();
  const saving = signal(false);
  const working = signal(false);
  const picked = signal<readonly string[]>([]);

  // Until the host's settings arrive, the ones it starts with (`DEFAULT_WORKSPACE_CLEANUP_SETTINGS`).
  const settings = (): WorkspaceCleanupSettings =>
    host.section<WorkspaceSections["settings"]>("workspaces", "settings") ??
    DEFAULT_WORKSPACE_CLEANUP_SETTINGS;
  const report = (): WorkspaceSections["report"] | undefined =>
    host.section<WorkspaceSections["report"]>("workspaces", "report");
  const list = (): WorkspaceView[] =>
    host.section<WorkspaceSections["list"]>("workspaces", "list") ?? [];

  async function save(patch: Partial<WorkspaceCleanupSettings>) {
    if (saving()) return;
    saving.set(true);
    await host.action(() => host.call("workspaces", "setSettings", patch));
    saving.set(false);
  }
  async function scan() {
    if (working()) return;
    working.set(true);
    await host.action(() => host.call("workspaces", "scan", {}));
    working.set(false);
  }
  async function runNow() {
    if (working()) return;
    working.set(true);
    await host.action(() => host.call("workspaces", "runNow", {}));
    working.set(false);
  }
  const days = (count: number | null) =>
    count === null
      ? uiText("workspacesRuleOff")
      : uiText("workspacesDays", { days: count });
  const time = (at: number) =>
    new Intl.DateTimeFormat(formatLocale(), {
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(at));
  const unsigned = () => {
    const scanned = list().filter((one) => one.facts === null);
    return scanned.length;
  };
  const rowStyle = {
    ...row,
    minHeight: space[40],
    gap: space[16],
    paddingHorizontal: space[16],
    paddingVertical: space[8],
    borderBottomWidth: 1,
    borderColor: c().border,
  };
  return (
    <View style={grow}>
      <If when={!host.can("workspaces.setSettings")}>
        <EmptyState
          size="page"
          width="narrow"
          style={emptyStyle}
          status={host.state().ops.length ? "error" : "loading"}
          loading={uiText("loadingEllipsis")}
          error={{
            art: "tasks",
            tone: "quiet",
            title: uiText("workspacesUnsupported"),
            description: uiText("loadFailedUnsupported"),
          }}
          empty={{ title: uiText("workspacesUnsupported") }}
        />
      </If>
      <If when={host.can("workspaces.setSettings")}>
        <SmoothScroll style={grow} scrollbar={false}>
          <SectionHeader
            title={uiText("workspacesRules")}
            phone={props.phone}
          />
          <View style={rowStyle}>
            <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
              <Label>{uiText("workspacesRuleFinished")}</Label>
              <Label variant="small" tone="muted">
                {uiText("workspacesRuleFinishedHint")}
              </Label>
            </View>
            <ToggleSwitch
              label={uiText("workspacesRuleFinished")}
              checked={settings().finished}
              disabled={saving()}
              onChange={(value) => void save({ finished: value })}
            />
          </View>
          <View style={rowStyle}>
            <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
              <Label>{uiText("workspacesRuleMerged")}</Label>
              <Label variant="small" tone="muted">
                {uiText("workspacesRuleMergedHint")}
              </Label>
            </View>
            <ActionMenu
              label={uiText("workspacesRuleMerged")}
              value={days(settings().merged)}
              triggerStyle={{
                width: daysWidth,
                height: space[24],
                paddingLeft: space[12],
                paddingRight: space[8],
              }}
            >
              <ActionItem
                label={uiText("workspacesRuleOff")}
                checked={settings().merged === null}
                onSelect={() => void save({ merged: null })}
              />
              <Each of={[...MERGED_DAYS]}>
                {(count) => (
                  <ActionItem
                    label={days(count())}
                    checked={settings().merged === count()}
                    onSelect={() => void save({ merged: count() })}
                  />
                )}
              </Each>
            </ActionMenu>
          </View>
          <View style={rowStyle}>
            <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
              <Label>{uiText("workspacesRuleIdle")}</Label>
              <Label variant="small" tone="muted">
                {uiText("workspacesRuleIdleHint")}
              </Label>
            </View>
            <ActionMenu
              label={uiText("workspacesRuleIdle")}
              value={days(settings().idle)}
              triggerStyle={{
                width: daysWidth,
                height: space[24],
                paddingLeft: space[12],
                paddingRight: space[8],
              }}
            >
              <ActionItem
                label={uiText("workspacesRuleOff")}
                checked={settings().idle === null}
                onSelect={() => void save({ idle: null })}
              />
              <Each of={[...IDLE_DAYS]}>
                {(count) => (
                  <ActionItem
                    label={days(count())}
                    checked={settings().idle === count()}
                    onSelect={() => void save({ idle: count() })}
                  />
                )}
              </Each>
            </ActionMenu>
          </View>
          <View style={rowStyle}>
            <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
              <Label>{uiText("workspacesKeepIgnored")}</Label>
              <Label variant="small" tone="muted">
                {uiText("workspacesKeepIgnoredHint")}
              </Label>
            </View>
            <ToggleSwitch
              label={uiText("workspacesKeepIgnored")}
              checked={settings().keepIgnoredFiles}
              disabled={saving()}
              onChange={(value) => void save({ keepIgnoredFiles: value })}
            />
          </View>
          <View style={rowStyle}>
            <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
              <Label>{uiText("workspacesDeleteMergedBranch")}</Label>
              <Label variant="small" tone="muted">
                {uiText("workspacesDeleteMergedBranchHint")}
              </Label>
            </View>
            <ToggleSwitch
              label={uiText("workspacesDeleteMergedBranch")}
              checked={settings().deleteMergedBranch}
              disabled={saving()}
              onChange={(value) => void save({ deleteMergedBranch: value })}
            />
          </View>

          <SectionHeader title={uiText("workspacesList")} phone={props.phone}>
            <Button
              label={
                working()
                  ? uiText("workspacesLooking")
                  : uiText("workspacesLookNow")
              }
              size={control.sm}
              disabled={working()}
              onPress={() => void runNow()}
            />
            <Button
              label={
                working()
                  ? uiText("workspacesScanning")
                  : uiText("workspacesScan")
              }
              size={control.sm}
              icon="refresh"
              disabled={working()}
              onPress={() => void scan()}
            />
          </SectionHeader>
          <If
            when={list().length === 0}
            else={
              <View>
                <Each of={list()}>
                  {(entry) => (
                    <WorkspaceRow
                      view={entry()}
                      onRemove={() => picked.set([entry().key])}
                    />
                  )}
                </Each>
              </View>
            }
          >
            <EmptyState
              size="page"
              width="narrow"
              style={emptyStyle}
              status={unsigned() > 0 ? "loading" : "empty"}
              loading={uiText("workspacesScanning")}
              error={null}
              empty={{
                art: "tasks",
                title: uiText("workspacesEmpty"),
                description: uiText("workspacesEmptyHint"),
              }}
            />
          </If>

          <SectionHeader
            title={uiText("workspacesReport")}
            phone={props.phone}
          />
          <View style={{ ...rowStyle, borderBottomWidth: 0 }}>
            <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
              <Label variant="small" tone="muted">
                <If
                  when={report()?.runs[0]}
                  else={uiText("workspacesNoLookYet")}
                >
                  {(run) =>
                    uiText("workspacesLastLook", {
                      removed: run().counts.removed,
                      kept: run().counts.kept,
                    })
                  }
                </If>
              </Label>
              <Label variant="small" tone="muted">
                <If
                  when={report()?.nextRunAt}
                  else={uiText("workspacesNoNextLook")}
                >
                  {(at) => uiText("workspacesNextLook", { time: time(at()) })}
                </If>
              </Label>
            </View>
          </View>
        </SmoothScroll>
      </If>
      <If when={picked().length > 0}>
        <WorkspaceRemoveDialog
          keys={picked()}
          phone={props.phone}
          onClose={() => picked.set([])}
        />
      </If>
    </View>
  );
}

/** One worktree: the task it is, where it is, what it holds, and what the rules make of it. What
 * machines name — the task's number, the branch, the path — is monospace, as it is everywhere. */
function WorkspaceRow(props: { view: WorkspaceView; onRemove: () => void }) {
  const c = colors();
  const task = () => props.view.kind === "task";
  // What a screen reader says of the row's Remove, since every row has one.
  const name = () =>
    task()
      ? `#${props.view.number ?? "?"} ${props.view.title ?? ""}`.trim()
      : uiText("workspacesLeftover");
  return (
    <View
      style={{
        ...row,
        gap: space[12],
        paddingHorizontal: space[16],
        paddingVertical: space[8],
        borderBottomWidth: 1,
        borderColor: c().border,
        minHeight: space[48],
      }}
    >
      <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
        <View style={{ ...row, gap: space[4] }}>
          <If when={task()}>
            <Label variant="small" tone="muted" mono lines={1}>
              {`#${props.view.number ?? "?"}`}
            </Label>
          </If>
          <Label lines={1} style={{ flex: 1, minWidth: 0 }}>
            {task() ? (props.view.title ?? "") : uiText("workspacesLeftover")}
          </Label>
        </View>
        <Label variant="small" tone="muted" lines={1}>
          {props.view.machineName}
        </Label>
        <If when={props.view.branch}>
          {(branch) => (
            <Label variant="small" tone="muted" mono lines={1}>
              {branch()}
            </Label>
          )}
        </If>
        <Label variant="caption" tone="muted" mono lines={1}>
          {props.view.path}
        </Label>
        <If when={factsText(props.view) !== ""}>
          <Label variant="small" tone="muted" lines={2}>
            {factsText(props.view)}
          </Label>
        </If>
        <Label variant="small" tone="muted" lines={2}>
          {props.view.verdict === null ? "" : verdictText(props.view.verdict)}
        </Label>
      </View>
      <Button
        label={uiText("workspacesRemove")}
        accessibilityLabel={uiText("workspacesRemoveOf", { name: name() })}
        size={control.sm}
        tone="plain"
        onPress={props.onRemove}
      />
    </View>
  );
}
