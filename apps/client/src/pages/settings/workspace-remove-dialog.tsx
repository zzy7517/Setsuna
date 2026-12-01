/*
 * Taking a worktree away, as the list asked: the user is told what goes, and offered the two
 * things a removal refuses without a word from them — work not committed, and the branch.
 *
 * What the host decides is `tasks/cleanup.ts`: this dialog only says which worktrees, and what the
 * user allowed. A removal that was kept says why in the dialog rather than closing it.
 */
import type {
  WorkspaceView,
  WorkspacesRemoveResult,
} from "@eta/client-contracts";
import { signal, View } from "nsh";
import { Label, row } from "../../components";
import { ToggleSwitch } from "../../components/toggle-switch";
import { space } from "../../components/tokens";
import { uiText } from "../../i18n";
import { useHost } from "../../services/host";
import { ConfirmDialog } from "../../ui";
import { causeText } from "../../components/workspace-text";

/** Whether the worktree is one whose uncommitted work a removal would discard. */
const hasChanges = (view: WorkspaceView): boolean => {
  const changes = view.facts?.changes;
  return (
    changes !== null &&
    changes !== undefined &&
    (changes.staged > 0 || changes.unstaged > 0 || changes.untracked > 0)
  );
};

export function WorkspaceRemoveDialog(props: {
  /** What the user picked; empty is closed. */
  views: readonly WorkspaceView[];
  phone?: boolean;
  onClose: () => void;
}) {
  const host = useHost();
  const busy = signal(false);
  const problem = signal<string | undefined>(undefined);
  const discard = signal(false);
  const deleteBranches = signal(false);
  const one = () => (props.views.length === 1 ? props.views[0] : undefined);
  const dirty = () => props.views.some(hasChanges);
  async function remove() {
    if (busy()) return;
    busy.set(true);
    problem.set(undefined);
    const result = await host.action(() =>
      host.call<WorkspacesRemoveResult>("workspaces", "remove", {
        keys: props.views.map((view) => view.key),
        ...(discard() ? { discardChanges: true } : {}),
        ...(deleteBranches() ? { deleteBranches: true } : {}),
      }),
    );
    busy.set(false);
    // A call that failed says why in the banner; one that answered says of each what it did.
    if (result === undefined) return;
    const failed = result.rows.find((row) => row.outcome === "failed");
    const kept = result.rows.find((row) => row.outcome === "kept");
    if (failed !== undefined) {
      problem.set(failed.error ?? uiText("workspacesRemoveFailed"));
      return;
    }
    if (kept !== undefined) {
      problem.set(causeText(kept.cause ?? "unreadable"));
      return;
    }
    props.onClose();
  }
  return (
    <ConfirmDialog
      title={uiText("workspacesRemoveTitle")}
      description={
        props.views.length === 1
          ? uiText("workspacesRemoveDescription", { path: one()?.path ?? "" })
          : uiText("workspacesRemoveMany", { count: props.views.length })
      }
      confirmLabel={uiText("workspacesRemove")}
      tone="danger"
      phone={props.phone === true}
      busy={busy()}
      error={problem()}
      onConfirm={() => void remove()}
      onClose={props.onClose}
    >
      <View style={{ gap: space[12], paddingTop: space[8] }}>
        <If when={dirty()}>
          <View style={{ ...row, gap: space[12] }}>
            <Label variant="small" style={{ flex: 1 }}>
              {uiText("workspacesDiscardChanges")}
            </Label>
            <ToggleSwitch
              label={uiText("workspacesDiscardChanges")}
              checked={discard()}
              disabled={busy()}
              onChange={(value) => discard.set(value)}
            />
          </View>
        </If>
        <View style={{ ...row, gap: space[12] }}>
          <Label variant="small" style={{ flex: 1 }}>
            {uiText("workspacesDeleteBranch")}
          </Label>
          <ToggleSwitch
            label={uiText("workspacesDeleteBranch")}
            checked={deleteBranches()}
            disabled={busy()}
            onChange={(value) => deleteBranches.set(value)}
          />
        </View>
      </View>
    </ConfirmDialog>
  );
}
