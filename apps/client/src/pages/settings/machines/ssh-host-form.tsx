import type {
  SshConfigHostResolved,
  SshConfigHostView,
  SshHostResults,
  SshHostView,
} from "@eta/client-contracts";
import type { JSX } from "nsh";
import { cleanup, signal, View } from "nsh";
import {
  ActionItem,
  ActionMenu,
  Button,
  colors,
  dialogWidth,
  Field,
  grow,
  Label,
  Modal,
  row,
  SmoothScroll,
  textFaces,
  textStyle,
} from "../../../components";
import { showToast } from "../../../components/toast";
import { control, space } from "../../../components/tokens";
import { uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { parseSshTarget, sshFailure } from "../../../services/ssh-hosts";
import { Callout, Disclosure } from "../../../ui";

/** The port ssh connects on when none is said. */
const DEFAULT_PORT = 22;
/** The dialog's height off phones: the form, and Advanced open under it, scroll within. */
const dialogHeight = 520;

/**
 * Add an SSH host, or edit one (after orca's Add SSH host): a name, the host or an ssh config
 * alias, the user, the port, an identity file (empty is the agent's), and under Advanced a
 * proxy command and a jump host, each with a word of what it is (a proxy command runs in a
 * shell on this computer; the two are one way in, not two). One alias of `~/.ssh/config` fills
 * the form in, as `ssh -G` resolves it; every alias not added yet can be imported at once.
 * Adding connects to nothing: the host's key and the sign-in are tried by "Test connection",
 * on the row.
 */
export function SshHostForm(props: {
  phone: boolean;
  editing?: SshHostView | undefined;
  onClose: () => void;
}) {
  const host = useHost();
  const c = colors();
  const type = textFaces();
  const phone = () => props.phone;
  const editing = () => props.editing;
  const name = signal(props.editing?.name ?? "");
  const target = signal(props.editing?.host ?? "");
  const username = signal(props.editing?.username ?? "");
  const port = signal(String(props.editing?.port ?? DEFAULT_PORT));
  const identityFile = signal(props.editing?.identityFile ?? "");
  const proxyCommand = signal(props.editing?.proxyCommand ?? "");
  const jumpHost = signal(props.editing?.jumpHost ?? "");
  const advanced = signal(
    (props.editing?.proxyCommand ?? "") !== "" ||
      (props.editing?.jumpHost ?? "") !== "",
  );
  /** The keys the config names for the alias last filled in, shown under the identity file. */
  const configKeys = signal<string[]>([]);
  const config = signal<SshConfigHostView[] | undefined>(undefined);
  const busy = signal(false);
  /** Why the host refused what was sent, or why an alias could not be read. */
  const failure = signal<string | undefined>(undefined);
  let alive = true;
  cleanup(() => {
    alive = false;
  });
  // The aliases of ~/.ssh/config, for the picker; none when there is no config.
  void host
    .call<SshHostResults["configHosts"]>("sshHosts", "configHosts", {})
    .then(
      (result) => {
        if (alive) config.set(result.hosts);
      },
      () => {
        if (alive) config.set([]);
      },
    );

  const portNumber = () => Number(port().trim());
  const portOk = () =>
    /^\d+$/.test(port().trim()) && portNumber() >= 1 && portNumber() <= 65535;
  const valid = () => target().trim() !== "" && portOk();
  const close = () => {
    if (!busy()) props.onClose();
  };

  /** An alias as `ssh -G` resolves it fills the form in. The identity file is left empty, so that every key the config names for the alias is offered, as orca's form does. */
  async function fill(alias: string) {
    if (busy()) return;
    busy.set(true);
    failure.set(undefined);
    try {
      const resolved = await host.call<SshConfigHostResolved>(
        "sshHosts",
        "resolveConfigHost",
        { alias },
      );
      // The alias is what ssh is given: everything the config says of it still applies.
      target.set(resolved.alias);
      username.set(resolved.username);
      port.set(String(resolved.port));
      proxyCommand.set(resolved.proxyCommand);
      jumpHost.set(resolved.jumpHost);
      if (resolved.proxyCommand !== "" || resolved.jumpHost !== "")
        advanced.set(true);
      identityFile.set("");
      configKeys.set(resolved.identityFiles);
      if (name().trim() === "") name.set(resolved.alias);
    } catch (problem) {
      failure.set(sshFailure(problem));
    } finally {
      busy.set(false);
    }
  }

  /** Every alias not added yet, as the config describes them. */
  async function importAll() {
    const aliases = (config() ?? [])
      .filter((one) => !one.alreadyAdded)
      .map((one) => one.alias);
    if (aliases.length === 0 || busy()) return;
    busy.set(true);
    failure.set(undefined);
    try {
      const result = await host.action(() =>
        host.call<SshHostResults["importConfig"]>("sshHosts", "importConfig", {
          aliases,
        }),
      );
      if (result !== undefined) {
        showToast({
          title: uiText("sshHostsImported", { count: result.added }),
          tone: "green",
        });
        props.onClose();
      }
    } finally {
      busy.set(false);
    }
  }

  async function save() {
    if (busy() || !valid()) return;
    busy.set(true);
    failure.set(undefined);
    // A user or a port typed with the host fills the field left as it was (orca's form).
    const typed = parseSshTarget(target());
    const portDefault =
      port().trim() === "" || port().trim() === String(DEFAULT_PORT);
    const fields = {
      name: name().trim(),
      host: typed?.host ?? target().trim(),
      port:
        typed?.port !== undefined && portDefault ? typed.port : portNumber(),
      username: username().trim() || typed?.username || "",
      identityFile: identityFile().trim(),
      proxyCommand: proxyCommand().trim(),
      jumpHost: jumpHost().trim(),
    };
    try {
      if (editing() !== undefined) {
        await host.call<SshHostResults["update"]>("sshHosts", "update", {
          hostId: editing()!.id,
          ...fields,
        });
      } else {
        const result = await host.call<SshHostResults["add"]>(
          "sshHosts",
          "add",
          fields,
        );
        showToast({
          title: uiText(
            result.existed ? "sshHostAddedAlready" : "sshHostAdded",
            { name: result.host.name },
          ),
          tone: result.existed ? "blue" : "green",
        });
      }
      props.onClose();
    } catch (problem) {
      failure.set(sshFailure(problem));
    } finally {
      busy.set(false);
    }
  }

  const field = {
    height: phone() ? control.touch : control.lg,
    paddingHorizontal: space[12],
    ...textStyle(type("small")),
    borderColor: c().strong,
  };
  /** A field above its box, with a hint under it. */
  const fieldBox = (
    label: string,
    hint: string | undefined,
    box: JSX.Element,
  ) => (
    <View style={{ gap: space[4] }}>
      <Label variant="caption">{label}</Label>
      {box}
      <If when={hint}>
        {(text) => (
          <Label variant="small" tone="muted">
            {text()}
          </Label>
        )}
      </If>
    </View>
  );
  const aliases = () =>
    (config() ?? []).filter((one) => one.alias !== editing()?.host);
  const notAdded = () => aliases().filter((one) => !one.alreadyAdded).length;
  return (
    <Modal
      title={uiText(editing() ? "sshHostEditTitle" : "sshHostAddTitle")}
      phone={phone()}
      sheet={phone()}
      phonePage={phone()}
      overPhoneNavigation={phone()}
      modalFocus
      blurBackdrop={!phone()}
      width={phone() ? undefined : dialogWidth.md}
      height={phone() ? "100%" : dialogHeight}
      onClose={close}
    >
      <SmoothScroll style={grow} scrollbar={false}>
        <View style={{ padding: space[16], gap: space[16] }}>
          <If when={editing() === undefined}>
            <Label variant="small" tone="muted">
              {uiText("sshKeysOnly")}
            </Label>
          </If>
          <If when={editing() !== undefined}>
            <Label variant="small" tone="muted">
              {uiText("sshChangesApply")}
            </Label>
          </If>
          {fieldBox(
            uiText("sshHostNameLabel"),
            undefined,
            <Field
              label={uiText("sshHostNameLabel")}
              placeholder={uiText("sshHostNamePlaceholder")}
              value={name()}
              onChange={name.set}
              style={field}
            />,
          )}
          {fieldBox(
            uiText("sshHostField"),
            undefined,
            <Field
              label={uiText("sshHostField")}
              placeholder={uiText("sshHostPlaceholder")}
              value={target()}
              onChange={target.set}
              onSubmit={() => void save()}
              invalid={target().trim() === "" && failure() !== undefined}
              style={field}
            />,
          )}
          {/* One alias fills the form in; every alias not added yet is imported at once. */}
          <View style={{ ...row, alignItems: "center", gap: space[8] }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <ActionMenu
                label={uiText("sshFromConfigPicker")}
                value={uiText("sshFromConfigPicker")}
                disabled={busy() || config() === undefined}
                // Opened with nothing to offer, it says so; with aliases, only they are shown.
                empty={
                  aliases().length === 0
                    ? uiText("sshNoConfigHosts")
                    : undefined
                }
                popupWidth={320}
                sheetTitle={uiText("sshFromConfigPicker")}
                triggerStyle={{
                  height: control.sm,
                  paddingHorizontal: space[8],
                  borderWidth: 1,
                  borderColor: c().strong,
                }}
              >
                <Each of={aliases()} key={(one) => one.alias}>
                  {(one) => (
                    <ActionItem
                      label={one().alias}
                      detail={`${one().username ? `${one().username}@` : ""}${one().hostname}:${one().port}${one().alreadyAdded ? ` · ${uiText("sshAlreadyAdded")}` : ""}`}
                      onSelect={() => void fill(one().alias)}
                    />
                  )}
                </Each>
              </ActionMenu>
            </View>
            <If when={notAdded() > 0}>
              <Button
                label={uiText("sshImportAll", { count: notAdded() })}
                tone="ghost"
                size={control.sm}
                labelTone="muted"
                hoverTone="ink"
                disabled={busy()}
                onPress={() => void importAll()}
              />
            </If>
          </View>
          <View style={{ ...row, gap: space[12] }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              {fieldBox(
                uiText("sshUsername"),
                undefined,
                <Field
                  label={uiText("sshUsername")}
                  value={username()}
                  onChange={username.set}
                  style={field}
                />,
              )}
            </View>
            <View style={{ width: phone() ? 96 : 112, flexShrink: 0 }}>
              {fieldBox(
                uiText("sshPort"),
                undefined,
                <Field
                  label={uiText("sshPort")}
                  value={port()}
                  onChange={port.set}
                  invalid={!portOk()}
                  style={field}
                />,
              )}
            </View>
          </View>
          {fieldBox(
            uiText("sshIdentityFile"),
            uiText("sshIdentityHint"),
            <Field
              label={uiText("sshIdentityFile")}
              placeholder="~/.ssh/id_ed25519"
              value={identityFile()}
              onChange={identityFile.set}
              style={field}
            />,
          )}
          <If when={configKeys().length > 0}>
            <Label variant="small" tone="muted">
              {uiText("sshConfigKeys", { keys: configKeys().join(", ") })}
            </Label>
          </If>
          {/* Above Advanced, not under it: with Advanced open the form is taller than the
              dialog, and a refusal the host makes of one of its two fields (both ways in at
              once) would be out of sight when "Add host" seems to do nothing. */}
          <If when={failure()}>
            {(why) => <Callout tone="danger" inline title={why()} />}
          </If>
          <Disclosure.Root open={advanced} onOpenChange={advanced.set}>
            <Disclosure.Trigger
              label={uiText("sshAdvanced")}
              style={{ paddingVertical: space[4] }}
            />
            <Disclosure.Content>
              <View style={{ gap: space[16], paddingTop: space[8] }}>
                {/* Each says what it is: a proxy command is run in a shell on this computer, and the two are one way in, not two. */}
                {fieldBox(
                  uiText("sshProxyCommand"),
                  uiText("sshProxyCommandHint"),
                  <Field
                    label={uiText("sshProxyCommand")}
                    placeholder="nc %h %p"
                    value={proxyCommand()}
                    onChange={proxyCommand.set}
                    style={field}
                  />,
                )}
                {fieldBox(
                  uiText("sshJumpHost"),
                  uiText("sshJumpHostHint"),
                  <Field
                    label={uiText("sshJumpHost")}
                    placeholder="user@bastion"
                    value={jumpHost()}
                    onChange={jumpHost.set}
                    style={field}
                  />,
                )}
              </View>
            </Disclosure.Content>
          </Disclosure.Root>
        </View>
      </SmoothScroll>
      <View
        style={{
          ...row,
          justifyContent: "flex-end",
          alignItems: "center",
          gap: space[8],
          paddingHorizontal: space[16],
          paddingVertical: space[12],
          borderTopWidth: 1,
          borderColor: c().border,
        }}
      >
        <Button
          label={uiText("cancel")}
          size={phone() ? control.touch : control.md}
          disabled={busy()}
          onPress={close}
        />
        <Button
          label={uiText(editing() ? "save" : "sshAddHost")}
          tone="primary"
          size={phone() ? control.touch : control.md}
          busy={busy()}
          disabled={!valid()}
          onPress={() => void save()}
        />
      </View>
    </Modal>
  );
}
