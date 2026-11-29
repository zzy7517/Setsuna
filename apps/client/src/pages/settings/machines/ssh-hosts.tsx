import type { SshHostResults, SshHostView } from "@eta/client-contracts";
import { signal, View } from "nsh";
import {
  ActionItem,
  Button,
  colors,
  Icon,
  Label,
  Modal,
  row,
} from "../../../components";
import { EmptyState } from "../../../components/empty-state";
import { showToast } from "../../../components/toast";
import { control, icon, space, weight } from "../../../components/tokens";
import { uiText } from "../../../i18n";
import { relativeTime, useHost } from "../../../services/host";
import {
  sshAddress,
  sshTestStatus,
  useSshHosts,
} from "../../../services/ssh-hosts";
import { ConfirmDialog } from "../../../ui";
import { emptyStyle, EntityRow, SectionHeader } from "../section";
import { SshHostForm } from "./ssh-host-form";

/**
 * The SSH hosts, as a section of Settings › Machines: a computer reached with `ssh`, whose
 * folders can be walked and added as projects (`sshHosts` on the host). Each row says how it is
 * reached, which key stands for it, and what the last connection came to; from its menu a
 * connection is tested, the host is edited, or it is forgotten. Shown for a host that has
 * `sshHosts.add`; what runs on a machine is still this machine's section above.
 */
export function SshHostsSection(props: { phone: boolean }) {
  const hosts = useSshHosts();
  const adding = signal(false);
  return (
    <>
      <SectionHeader
        title={uiText("sshHosts")}
        count={hosts().length}
        description={uiText("sshHostsHint")}
        phone={props.phone}
      >
        <Button
          label={uiText("addSshHost")}
          icon="plus"
          size={props.phone ? control.md : undefined}
          style={
            props.phone
              ? { paddingHorizontal: space[12], gap: space[4] }
              : undefined
          }
          onPress={() => adding.set(true)}
        />
      </SectionHeader>
      <If when={!hosts().length}>
        <EmptyState
          size="row"
          status="empty"
          loading={null}
          error={null}
          empty={{
            title: uiText("noSshHosts"),
            description: uiText("noSshHostsHint"),
          }}
          style={emptyStyle}
        />
      </If>
      <Each of={hosts()} key={(one) => one.id}>
        {(one) => <SshHostRow item={one()} phone={props.phone} />}
      </Each>
      <If when={adding()}>
        <SshHostForm phone={props.phone} onClose={() => adding.set(false)} />
      </If>
    </>
  );
}

/** What the row says under the name: the address, and which key stands for the host. */
function metaOf(item: SshHostView) {
  const fromConfig = item.source === "ssh-config";
  // Without a key file of its own, a host that is an alias of the config is keyed by whatever
  // its block there names: ssh reads the block for the alias however the host was added.
  const key = item.identityFile
    ? uiText("sshKeyFile", {
        name: item.identityFile.split(/[\\/]/).at(-1) ?? item.identityFile,
      })
    : item.configHost !== null
      ? uiText("sshKeyFromConfig")
      : uiText("sshAgentKey");
  // What the host said its system is (`uname -s`, lower-cased), read as people name the two
  // usual ones; anything else is shown as it came, and nothing is invented for a host not reached.
  const system = (os: string): string =>
    os === "linux" ? "Linux" : os === "darwin" ? "macOS" : os;
  const facts = [item.os && system(item.os), item.home].filter(Boolean);
  return (
    <>
      <Label variant="small" tone="mutedInk" lines={1}>
        {sshAddress(item)}
      </Label>
      <Label variant="small" tone="muted" lines={1}>
        {
          // A config host without a key file would say the config twice.
          [
            key,
            fromConfig && item.identityFile !== "" && uiText("sshFromConfig"),
            ...facts,
          ]
            .filter(Boolean)
            .join(" · ")
        }
      </Label>
    </>
  );
}

/**
 * One host: its name and how it is reached, what the last connection came to, and its menu; a
 * connection being tested, the edit form and the question before forgetting are the row's own,
 * as a machine's are, so the menu closes behind them.
 */
function SshHostRow(props: { item: SshHostView; phone: boolean }) {
  const host = useHost();
  const c = colors();
  const sheet = signal(false);
  const testing = signal(false);
  const dialog = signal<"" | "edit" | "remove">("");
  const item = () => props.item;
  const status = () => sshTestStatus(item());
  // Not tested yet is a machine's offline: a grey dot.
  const statusColor = () =>
    status().tone === "ok"
      ? c().green
      : status().tone === "failed"
        ? c().red
        : c().strong;
  /** What the last connection failed at, and what to do; under the row, as a machine's update failure is. */
  const failure = () => item().lastTest?.failure;
  /** Connect once; what came of it the row shows, a failure included. */
  async function test() {
    if (testing()) return;
    testing.set(true);
    await host.action(() =>
      host.call<SshHostResults["test"]>("sshHosts", "test", {
        hostId: item().id,
      }),
    );
    testing.set(false);
  }
  const testLabel = () => uiText(testing() ? "sshTesting" : "sshTest");
  const actions = () => (
    <>
      <ActionItem
        label={testLabel()}
        disabled={testing()}
        onSelect={() => void test()}
      />
      <ActionItem
        label={uiText("sshEditHost")}
        onSelect={() => dialog.set("edit")}
      />
      <ActionItem
        label={uiText("sshRemoveHost")}
        tone="red"
        onSelect={() => dialog.set("remove")}
      />
    </>
  );
  const tested = () => {
    const at = status().at;
    return at === undefined
      ? undefined
      : uiText("sshLastTested", { time: relativeTime(at) });
  };
  return (
    <>
      <EntityRow
        title={item().name}
        accessibilityLabel={item().name}
        leading={<Icon name="terminal" size={icon.md} tone="muted" />}
        meta={
          <View style={{ gap: space[2] }}>
            {metaOf(item())}
            <If when={tested()}>
              <Label variant="caption" tone="muted" lines={1}>
                {tested()}
              </Label>
            </If>
          </View>
        }
        stacked={props.phone}
        status={{ label: status().label, color: statusColor() }}
        laneWidth={props.phone ? undefined : 88}
        {...(props.phone
          ? {}
          : {
              menu: actions(),
              menuLabel: uiText("sshHostActions", { name: item().name }),
              // The trigger opens nothing while a connection is being tested.
              menuDisabled: testing(),
            })}
      />
      <If when={props.phone}>
        <View style={{ position: "absolute", top: space[8], right: space[16] }}>
          <Button
            label={uiText("sshHostActions", { name: item().name })}
            icon="more"
            iconOnly
            tone="ghost"
            size={control.md}
            style={{ width: space[24], paddingHorizontal: 0 }}
            onPress={() => sheet.set(true)}
          />
        </View>
      </If>
      <If when={failure()}>
        {(why) => (
          <View
            testID="ssh-host-failure"
            style={{
              paddingLeft: space[16] + space[24] + space[8],
              paddingRight: space[16],
              paddingBottom: space[8],
              gap: space[4],
              ...(props.phone
                ? {}
                : { ...row, alignItems: "flex-start", gap: space[8] }),
            }}
          >
            <View style={{ flex: 1, minWidth: 0, gap: space[4] }}>
              <Label variant="small" tone="red" weight={weight.regular}>
                {why().text}
              </Label>
              <Label variant="small" tone="muted">
                {why().next}
              </Label>
            </View>
            <If when={!props.phone}>
              <Button
                label={testLabel()}
                tone="ghost"
                size={control.sm}
                labelTone="muted"
                hoverTone="ink"
                busy={testing()}
                onPress={() => void test()}
              />
            </If>
          </View>
        )}
      </If>
      <If when={sheet()}>
        <Modal
          title={item().name}
          phone
          sheet
          plainSheetHeader
          overPhoneNavigation
          onClose={() => sheet.set(false)}
        >
          <View
            style={{
              ...row,
              minHeight: control.touch,
              paddingHorizontal: space[16],
              gap: space[12],
              borderBottomWidth: 1,
              borderColor: c().border,
            }}
          >
            <Label style={{ flex: 1 }}>{sshAddress(item())}</Label>
            <Label variant="small" tone="muted">
              {status().label}
            </Label>
          </View>
          <View style={{ borderTopWidth: 1, borderColor: c().border }}>
            <Each of={["test", "edit", "remove"] as const} key={(one) => one}>
              {(one) => (
                <View
                  role="button"
                  accessibilityLabel={
                    one() === "test"
                      ? testLabel()
                      : one() === "edit"
                        ? uiText("sshEditHost")
                        : uiText("sshRemoveHost")
                  }
                  accessibilityState={{
                    disabled: one() === "test" && testing(),
                  }}
                  onPress={() => {
                    sheet.set(false);
                    const chosen = one();
                    if (chosen === "test") void test();
                    else dialog.set(chosen);
                  }}
                  pressedStyle={{ backgroundColor: c().selected }}
                  style={{
                    ...row,
                    height: space[48],
                    paddingHorizontal: space[16],
                    borderBottomWidth: 1,
                    borderColor: c().border,
                  }}
                >
                  <Label tone={one() === "remove" ? "red" : "ink"}>
                    {one() === "test"
                      ? testLabel()
                      : one() === "edit"
                        ? uiText("sshEditHost")
                        : uiText("sshRemoveHost")}
                  </Label>
                </View>
              )}
            </Each>
          </View>
        </Modal>
      </If>
      <If when={dialog() === "edit"}>
        <SshHostForm
          phone={props.phone}
          editing={item()}
          onClose={() => dialog.set("")}
        />
      </If>
      <If when={dialog() === "remove"}>
        <RemoveSshHost
          item={item()}
          phone={props.phone}
          onClose={() => dialog.set("")}
        />
      </If>
    </>
  );
}

/**
 * Forgetting a host: what leaves with it, said before it does, and how many projects left
 * once it has (the count is the host's, known only then).
 */
function RemoveSshHost(props: {
  item: SshHostView;
  phone: boolean;
  onClose: () => void;
}) {
  const host = useHost();
  const busy = signal(false);
  // A refusal is said where every action's is (`host.action`).
  async function remove() {
    if (busy()) return;
    busy.set(true);
    const result = await host.action(() =>
      host.call<SshHostResults["remove"]>("sshHosts", "remove", {
        hostId: props.item.id,
      }),
    );
    busy.set(false);
    if (result === undefined) return;
    // What left the list with it, in the host's count (known only now): one, or more than one.
    showToast({
      title: uiText("sshHostForgotten", { name: props.item.name }),
      ...(result.projects > 0
        ? {
            body: uiText(
              result.projects === 1 ? "sshRemoveProject" : "sshRemoveProjects",
              { count: result.projects },
            ),
          }
        : {}),
      tone: "blue",
    });
    props.onClose();
  }
  return (
    <ConfirmDialog
      title={uiText("sshRemoveTitle")}
      description={uiText("sshRemoveDescription", { name: props.item.name })}
      confirmLabel={uiText("sshRemoveHost")}
      tone="danger"
      phone={props.phone}
      busy={busy()}
      onConfirm={() => void remove()}
      onClose={props.onClose}
    />
  );
}
