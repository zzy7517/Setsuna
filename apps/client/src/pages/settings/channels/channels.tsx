/**
 * Messaging: a chat-platform account, the group its direct messages land in, and who is heard.
 */
import type {
  ChannelPlatform,
  ChannelResults,
  ChannelStatus,
  ChannelView,
  ConversationSummary,
} from "@eta/client-contracts";
import { CHANNEL_PLATFORMS } from "@eta/client-contracts";
import { signal, View } from "nsh";
import {
  Button,
  Field,
  grow,
  Header,
  Label,
  row,
  SmoothScroll,
} from "../../../components";
import { ToggleSwitch } from "../../../components/toggle-switch";
import { showToast } from "../../../components/toast";
import { space, weight } from "../../../components/tokens";
import { uiText } from "../../../i18n";
import { problemDetail } from "../../../services/problem-text";
import { follow, useHost } from "../../../services/host";
import {
  Empty,
  LayoutSelect,
  Modal,
  SettingCell,
  SettingGroup,
  SettingRow,
  settingFieldStyle,
} from "../../../ui";
import { emptyStyle } from "../section";

const platformLabel = {
  telegram: "channelsPlatformTelegram",
  discord: "channelsPlatformDiscord",
  dingtalk: "channelsPlatformDingtalk",
  slack: "channelsPlatformSlack",
} as const satisfies Record<ChannelPlatform, string>;

const statusLabel = {
  connecting: "channelsStatusConnecting",
  connected: "channelsStatusConnected",
  needs_reauth: "channelsStatusReauth",
  error: "channelsStatusError",
  target_unavailable: "channelsStatusTarget",
  disabled: "channelsStatusDisabled",
} as const satisfies Record<ChannelStatus, string>;

export function ChannelsSettings(props: {
  phone: boolean;
  onBack: () => void;
}) {
  const host = useHost();
  follow(() => (host.can("channels.add") ? "channels" : undefined));
  const adding = signal(false);
  const channels = () => host.list<ChannelView>("channels");
  const groups = () =>
    host
      .conversations()
      .filter((item) => !item.archived && item.kind === "group");

  return (
    <View style={grow}>
      <Header
        title={uiText("channels")}
        onBack={props.phone ? props.onBack : undefined}
      />
      <SmoothScroll style={grow}>
        <View style={{ paddingBottom: space[24] }}>
          <SettingGroup title={uiText("channels")}>
            <SettingCell>
              <Label tone="muted" style={{ padding: space[16] }}>
                {uiText("channelsHint")}
              </Label>
            </SettingCell>
          </SettingGroup>
          <If
            when={channels().length === 0}
            else={
              <SettingGroup>
                <Each of={channels()}>
                  {(item) => (
                    <SettingCell>
                      <ChannelRow
                        item={item()}
                        onEnabled={(enabled) =>
                          void host
                            .call("channels", "setEnabled", {
                              channelId: item().id,
                              enabled,
                            })
                            .catch((error: unknown) =>
                              showToast({ title: problemDetail(error) }),
                            )
                        }
                        onRemove={() =>
                          void host
                            .call("channels", "remove", {
                              channelId: item().id,
                            })
                            .catch((error: unknown) =>
                              showToast({ title: problemDetail(error) }),
                            )
                        }
                      />
                    </SettingCell>
                  )}
                </Each>
              </SettingGroup>
            }
          >
            <View style={emptyStyle}>
              <Empty title={uiText("channelsEmpty")} />
            </View>
          </If>
          <View style={{ paddingHorizontal: space[16] }}>
            <Button
              label={uiText("channelsAdd")}
              tone="primary"
              disabled={!host.can("channels.add") || groups().length === 0}
              onPress={() => adding.set(true)}
            />
            <If when={groups().length === 0}>
              <Label tone="muted" style={{ paddingTop: space[8] }}>
                {uiText("channelsNoGroup")}
              </Label>
            </If>
          </View>
        </View>
      </SmoothScroll>
      <If when={adding()}>
        <ChannelForm
          phone={props.phone}
          groups={groups()}
          onClose={() => adding.set(false)}
        />
      </If>
    </View>
  );
}

function ChannelRow(props: {
  item: ChannelView;
  onEnabled: (enabled: boolean) => void;
  onRemove: () => void;
}) {
  const item = props.item;
  return (
    <View style={{ padding: space[16], gap: space[8] }}>
      <View style={row}>
        <Label weight={weight.medium} style={{ flex: 1 }} lines={1}>
          {item.name}
        </Label>
        <Label tone="muted">{uiText(platformLabel[item.platform])}</Label>
      </View>
      <Label
        tone={
          item.status === "error" || item.status === "needs_reauth"
            ? "warning"
            : "muted"
        }
      >
        {uiText(statusLabel[item.status])}
        {item.lastError ? ` · ${item.lastError}` : ""}
        {item.droppedCount > 0
          ? ` · ${uiText("channelsDropped", { count: item.droppedCount })}`
          : ""}
      </Label>
      <View style={{ ...row, gap: space[12] }}>
        <ToggleSwitch
          checked={item.enabled}
          label={uiText("channelsEnabled")}
          onChange={props.onEnabled}
        />
        <Button
          label={uiText("channelsRemove")}
          tone="plain"
          onPress={props.onRemove}
        />
      </View>
    </View>
  );
}

function ChannelForm(props: {
  phone: boolean;
  groups: ConversationSummary[];
  onClose: () => void;
}) {
  const host = useHost();
  const platform = signal<ChannelPlatform>("telegram");
  const name = signal("");
  const token = signal("");
  const appKey = signal("");
  const conversationId = signal(props.groups[0]?.id ?? "");
  const senders = signal("");
  const mirror = signal(true);
  const enabled = signal(true);
  const saving = signal(false);
  const needsKey = () => platform() === "dingtalk" || platform() === "slack";

  async function save() {
    if (saving()) return;
    saving.set(true);
    try {
      await host.call<ChannelResults["add"]>("channels", "add", {
        platform: platform(),
        name: name().trim(),
        conversationId: conversationId(),
        token: token().trim(),
        ...(needsKey() ? { appKey: appKey().trim() } : {}),
        allowedSenders: senders()
          .split(/[,\n]/)
          .map((item) => item.trim())
          .filter((item) => item !== ""),
        mirror: mirror(),
        enabled: enabled(),
      });
      props.onClose();
    } catch (error) {
      showToast({ title: problemDetail(error) });
    } finally {
      saving.set(false);
    }
  }

  return (
    <Modal
      title={uiText("channelsAdd")}
      phone={props.phone}
      onClose={props.onClose}
    >
      <View style={{ gap: space[12], padding: space[16] }}>
        <SettingRow name={uiText("channelsPlatform")} wide>
          <LayoutSelect
            accessibilityLabel={uiText("channelsPlatform")}
            value={platform()}
            items={CHANNEL_PLATFORMS.map((id) => ({
              value: id,
              title: uiText(platformLabel[id]),
            }))}
            onChange={(event) => platform.set(event.value as ChannelPlatform)}
            style={settingFieldStyle()}
          />
        </SettingRow>
        <Field
          label={uiText("channelsName")}
          value={name()}
          onChange={(value) => name.set(value)}
        />
        <Field
          label={uiText("channelsToken")}
          value={token()}
          masked
          placeholder={uiText("channelsTokenHint")}
          onChange={(value) => token.set(value)}
        />
        <If when={needsKey()}>
          <Field
            label={uiText("channelsAppKey")}
            value={appKey()}
            placeholder={uiText(
              platform() === "dingtalk"
                ? "channelsAppKeyDing"
                : "channelsAppKeySlack",
            )}
            onChange={(value) => appKey.set(value)}
          />
        </If>
        <SettingRow name={uiText("channelsGroup")} wide>
          <LayoutSelect
            accessibilityLabel={uiText("channelsGroup")}
            value={conversationId()}
            items={props.groups.map((group) => ({
              value: group.id,
              title: group.name,
            }))}
            onChange={(event) => {
              if (event.value !== null) conversationId.set(event.value);
            }}
            style={settingFieldStyle()}
          />
        </SettingRow>
        <Field
          label={uiText("channelsSenders")}
          value={senders()}
          placeholder={uiText("channelsSendersHint")}
          onChange={(value) => senders.set(value)}
        />
        <SettingRow
          name={uiText("channelsMirror")}
          hint={uiText("channelsMirrorHint")}
        >
          <ToggleSwitch
            checked={mirror()}
            label={uiText("channelsMirror")}
            onChange={(value) => mirror.set(value)}
          />
        </SettingRow>
        <SettingRow name={uiText("channelsEnabled")}>
          <ToggleSwitch
            checked={enabled()}
            label={uiText("channelsEnabled")}
            onChange={(value) => enabled.set(value)}
          />
        </SettingRow>
        <Button
          label={uiText("channelsSave")}
          tone="primary"
          busy={saving()}
          onPress={() => void save()}
        />
      </View>
    </Modal>
  );
}
