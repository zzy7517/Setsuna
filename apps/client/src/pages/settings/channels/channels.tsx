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
import { signal, View, windowSize } from "nsh";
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
  ConfirmDialog,
  dialogWidth,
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
  const editing = signal<ChannelView | undefined>();
  const removing = signal<ChannelView | undefined>();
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
          <Label
            variant="small"
            tone="muted"
            style={{
              paddingHorizontal: space[16],
              paddingTop: space[12],
              paddingBottom: space[4],
            }}
          >
            {uiText("channelsHint")}
          </Label>
          <If
            when={channels().length === 0}
            else={
              <SettingGroup>
                <Each of={channels()} key={(item) => item.id}>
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
                        onEdit={() => editing.set(item())}
                        onRemove={() => removing.set(item())}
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
      <If when={editing()}>
        {(item) => (
          <ChannelForm
            phone={props.phone}
            groups={groups()}
            existing={item()}
            onClose={() => editing.set(undefined)}
          />
        )}
      </If>
      <If when={removing()}>
        {(item) => (
          <ConfirmDialog
            title={uiText("channelsRemoveTitle", { name: item().name })}
            description={uiText("channelsRemoveBody")}
            confirmLabel={uiText("channelsRemove")}
            tone="danger"
            phone={props.phone}
            onConfirm={() => {
              const id = item().id;
              removing.set(undefined);
              void host
                .call("channels", "remove", { channelId: id })
                .catch((error: unknown) =>
                  showToast({ title: problemDetail(error) }),
                );
            }}
            onClose={() => removing.set(undefined)}
          />
        )}
      </If>
    </View>
  );
}

function ChannelRow(props: {
  item: ChannelView;
  onEnabled: (enabled: boolean) => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  return (
    <View style={{ padding: space[16], gap: space[8] }}>
      <View style={row}>
        <Label weight={weight.medium} style={{ flex: 1 }} lines={1}>
          {props.item.name}
        </Label>
        <Label tone="muted">{uiText(platformLabel[props.item.platform])}</Label>
      </View>
      <Label
        tone={
          props.item.status === "error" || props.item.status === "needs_reauth"
            ? "warning"
            : "muted"
        }
      >
        {uiText(statusLabel[props.item.status])}
        {props.item.lastError ? ` · ${props.item.lastError}` : ""}
        {props.item.droppedCount > 0
          ? ` · ${uiText("channelsDropped", { count: props.item.droppedCount })}`
          : ""}
      </Label>
      <View style={{ ...row, gap: space[12] }}>
        <ToggleSwitch
          checked={props.item.enabled}
          label={uiText("channelsEnabled")}
          onChange={props.onEnabled}
        />
        <Button
          label={uiText("channelsEdit")}
          tone="plain"
          onPress={props.onEdit}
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
  /** Set when the form changes an account. The platform stays; a blank token keeps the saved one. */
  existing?: ChannelView;
  onClose: () => void;
}) {
  const host = useHost();
  const existing = props.existing;
  const platform = signal<ChannelPlatform>(existing?.platform ?? "telegram");
  const name = signal(existing?.name ?? "");
  const token = signal("");
  const appKey = signal("");
  const conversationId = signal(
    existing?.conversationId ?? props.groups[0]?.id ?? "",
  );
  const senders = signal(existing?.allowedSenders.join(", ") ?? "");
  const mirror = signal(existing?.mirror ?? true);
  const enabled = signal(existing?.enabled ?? true);
  const saving = signal(false);
  const needsKey = () => platform() === "dingtalk" || platform() === "slack";
  const formHeight = () =>
    Math.min(dialogWidth.lg, windowSize().height - space[64] * 2);

  const senderIds = () =>
    senders()
      .split(/[,\n]/)
      .map((item) => item.trim())
      .filter((item) => item !== "");

  async function save() {
    if (saving()) return;
    saving.set(true);
    try {
      const nextToken = token().trim();
      const nextKey = appKey().trim();
      if (existing) {
        await host.call<ChannelResults["update"]>("channels", "update", {
          channelId: existing.id,
          name: name().trim(),
          conversationId: conversationId(),
          ...(nextToken ? { token: nextToken } : {}),
          ...(needsKey() && nextKey ? { appKey: nextKey } : {}),
          allowedSenders: senderIds(),
          mirror: mirror(),
          enabled: enabled(),
        });
      } else {
        await host.call<ChannelResults["add"]>("channels", "add", {
          platform: platform(),
          name: name().trim(),
          conversationId: conversationId(),
          token: nextToken,
          ...(needsKey() ? { appKey: nextKey } : {}),
          allowedSenders: senderIds(),
          mirror: mirror(),
          enabled: enabled(),
        });
      }
      props.onClose();
    } catch (error) {
      showToast({ title: problemDetail(error) });
    } finally {
      saving.set(false);
    }
  }

  return (
    <Modal
      title={uiText(existing ? "channelsEditTitle" : "channelsAdd")}
      phone={props.phone}
      onClose={props.onClose}
    >
      <SmoothScroll style={{ maxHeight: formHeight() }}>
        <View style={{ gap: space[12], padding: space[16] }}>
          <SettingRow name={uiText("channelsPlatform")} wide>
            <If
              when={existing}
              else={
                <LayoutSelect
                  accessibilityLabel={uiText("channelsPlatform")}
                  value={platform()}
                  items={CHANNEL_PLATFORMS.map((id) => ({
                    value: id,
                    title: uiText(platformLabel[id]),
                  }))}
                  onChange={(event) =>
                    platform.set(event.value as ChannelPlatform)
                  }
                  style={settingFieldStyle()}
                />
              }
            >
              <Label>{uiText(platformLabel[platform()])}</Label>
            </If>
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
            placeholder={uiText(
              existing ? "channelsTokenKeep" : "channelsTokenHint",
            )}
            onChange={(value) => token.set(value)}
          />
          <If when={needsKey()}>
            <Field
              label={uiText("channelsAppKey")}
              value={appKey()}
              masked={platform() === "slack"}
              placeholder={uiText(
                existing
                  ? "channelsTokenKeep"
                  : platform() === "dingtalk"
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
      </SmoothScroll>
    </Modal>
  );
}
