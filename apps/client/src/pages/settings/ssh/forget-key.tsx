import type { SshHostView } from "@eta/client-contracts";
import { View } from "nsh";
import { Label, row } from "../../../components";
import { CopyButton } from "../../../ui/copy-button";
import { control, space } from "../../../components/tokens";
import { uiText } from "../../../i18n";

/**
 * The command that forgets a host's old key in the user's own `known_hosts`, as a person runs it
 * in a terminal: `ssh-keygen -R`, on the host as OpenSSH writes it there (`[host]:port` off the
 * default port). The key Setsuna kept itself is forgotten by the command in the host's Details,
 * which names Setsuna's file.
 */
export function forgetKeyCommand(
  host: Pick<SshHostView, "host" | "port">,
): string {
  const target =
    host.port && host.port !== 22 ? `[${host.host}]:${host.port}` : host.host;
  const word = /[\s'[\]]/.test(target)
    ? `'${target.replaceAll("'", `'\\''`)}'`
    : target;
  return `ssh-keygen -R ${word}`;
}

/** Under a changed key's sentence: the command for the user's own file, to copy and run (after orca, which puts it in the sentence). */
export function ForgetKeyLine(props: { host: SshHostView }) {
  const command = () => forgetKeyCommand(props.host);
  return (
    <View
      style={{ ...row, alignItems: "center", gap: space[8], flexWrap: "wrap" }}
    >
      <Label variant="small" tone="muted" style={{ flex: 1, minWidth: 0 }}>
        {uiText("sshForgetKeyCommand")}
      </Label>
      <Label variant="small" mono>
        {command()}
      </Label>
      <CopyButton
        value={command}
        label={uiText("copy")}
        iconOnly
        size={control.sm}
      />
    </View>
  );
}
