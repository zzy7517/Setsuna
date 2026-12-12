import type {
  ConversationInfo,
  ConversationUsage,
  GenerationRate,
  MemberSpend,
  MemberView,
} from "@eta/client-contracts";
import { displaySpend } from "@eta/client-contracts";
import { effect, reduceMotion, signal, untracked, View } from "nsh";
import {
  ActionItem,
  ActionMenu,
  Button,
  colors,
  Label,
  row,
} from "../../components";
import { AgentFace } from "../../components/agent-face";
import { useContextUsage } from "../../components/context-ring";
import { hint } from "../../components/controls";
import { EmptyState } from "../../components/empty-state";
import { fade, motion, passing } from "../../components/motion";
import { RollingNumber } from "../../components/rolling-number";
import { StatusDot } from "../../components/status-dot";
import { avatar, icon, sizes, space } from "../../components/tokens";
import { formatLocale, uiText } from "../../i18n";
import { useHost } from "../../services/host";
import { activeReply, memberStatus } from "./member-status";
import { MemberStepsLedger, MemberStepsToggle } from "./member-steps";
import { exactTokens, formatUsd, tokens } from "../tasks/usage";

/** The bar atop the member list. */

export function ConversationMembers(props: {
  members: MemberView[];
  group: boolean;
  info?: ConversationInfo;
  expandedSession: string;
  onToggleSteps: (session: string) => void;
  onInspect: (member: { id: string; session: string }) => void;
  onInvite: () => void;
  onRemove: (agentId: string) => void;
}) {
  const host = useHost();
  const c = colors();
  /**
   * Whether members can be invited. A general chat lives in its one agent's own directory, where
   * nobody else's session runs: the host would refuse anyone, so the way in is not offered there.
   */
  const canInvite = () =>
    props.group &&
    host.projects().find((entry) => entry.id === props.info?.projectId)
      ?.kind !== "agent_home";
  const convUsage = () =>
    props.info
      ? (host.section<ConversationUsage | null>(
          `conversations.${props.info.id}`,
          "usage",
        ) ?? undefined)
      : undefined;
  const convUsageLine = (u: ConversationUsage) => {
    const parts = [uiText("usageTok", { count: tokens(u.total) })];
    if (u.cost !== null && u.cost > 0) parts.push(formatUsd(u.cost));
    if (u.unpriced > 0)
      parts.push(uiText("usageUnpricedCount", { count: String(u.unpriced) }));
    return parts.join(" · ");
  };
  const convUsageHint = (u: ConversationUsage) =>
    uiText("usageBreakdown", {
      input: exactTokens(u.input),
      output: exactTokens(u.output),
      cache: exactTokens(u.cacheRead + u.cacheWrite),
    });
  return (
    <>
      <View
        style={{
          ...row,
          justifyContent: "space-between",
          height: sizes.sectionHeader,
          paddingHorizontal: space[12],
          borderBottomWidth: 1,
          borderColor: c().border,
        }}
      >
        <Label variant="small" tone="muted">
          {uiText(
            props.members.length === 1
              ? "oneConversationMember"
              : "conversationMembers",
            {
              count: props.members.length,
            },
          )}
        </Label>
        <If when={canInvite()}>
          <Button
            label={uiText("invite2")}
            tone="ghost"
            labelTone="muted"
            disabled={props.info?.archived}
            onPress={props.onInvite}
          />
        </If>
      </View>
      <If when={convUsage()}>
        {(u) => (
          <View
            tooltip={hint(convUsageHint(u()), c)}
            style={{
              ...row,
              justifyContent: "space-between",
              paddingHorizontal: space[12],
              paddingVertical: space[4],
              borderBottomWidth: 1,
              borderColor: c().border,
            }}
          >
            <Label variant="caption" tone="muted">
              {uiText("usageChatTotal")}
            </Label>
            <Label variant="caption" tone="muted" lines={1}>
              {convUsageLine(u())}
            </Label>
          </View>
        )}
      </If>
      <If when={!props.members.length}>
        <EmptyState
          size="row"
          status="empty"
          loading={null}
          error={null}
          empty={{
            title: uiText("noMembersYet"),
            actions:
              canInvite() && !props.info?.archived
                ? [{ label: uiText("invite2"), onPress: props.onInvite }]
                : undefined,
          }}
          style={{ paddingHorizontal: space[12], paddingVertical: space[12] }}
        />
      </If>
      <Each of={props.members} key={(entry) => entry.agentId}>
        {(entry) => (
          <View style={{ borderBottomWidth: 1, borderColor: c().border }}>
            <View
              style={{
                ...row,
                paddingVertical: space[8],
                paddingHorizontal: space[12],
                gap: space[8],
              }}
            >
              <MemberFace agentId={entry().agentId} />
              <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                <View style={{ ...row, gap: space[4], minWidth: 0 }}>
                  <Label lines={1} style={{ flexShrink: 1, minWidth: 0 }}>
                    {host.agent(entry().agentId)?.name ?? uiText("agent")}
                  </Label>
                  <StatusDot
                    color={activeReply(entry().status) ? c().blue : c().muted}
                    opacity={activeReply(entry().status) ? 1 : 0.4}
                  />
                  <Label
                    variant="caption"
                    tone="muted"
                    lines={1}
                    style={{ flexShrink: 1, minWidth: 0 }}
                  >
                    {memberStatus(entry().status)}
                  </Label>
                  <If
                    when={
                      entry().status === "working" ? entry().sessionId : null
                    }
                  >
                    {(session) => <MemberRate session={session()} />}
                  </If>
                </View>
                <If
                  when={entry().sessionId}
                  else={
                    <Label variant="caption" tone="muted" lines={1}>
                      {uiText("memberNoConversation")}
                    </Label>
                  }
                >
                  {(session) => (
                    <MemberStats
                      session={session()}
                      model={host.agent(entry().agentId)?.model}
                    />
                  )}
                </If>
              </View>
              <View style={{ ...row, gap: space[4], flexShrink: 0 }}>
                <If when={entry().sessionId}>
                  {(session) => (
                    <>
                      <MemberStepsToggle
                        session={session()}
                        open={props.expandedSession === session()}
                        onToggle={() => props.onToggleSteps(session())}
                      />
                      <Button
                        label={uiText("inspectRun")}
                        onPress={() =>
                          props.onInspect({
                            id: entry().agentId,
                            session: session(),
                          })
                        }
                      />
                    </>
                  )}
                </If>
                <ActionMenu
                  label={uiText("memberActions", {
                    name: host.agent(entry().agentId)?.name ?? uiText("agent"),
                  })}
                  triggerStyle={{
                    minWidth: icon.md,
                    width: icon.md,
                    height: space[24],
                    paddingHorizontal: 0,
                  }}
                >
                  <If when={props.group && props.info}>
                    <ActionItem
                      label={uiText("makeSteward")}
                      disabled={
                        props.info?.stewardId === entry().agentId ||
                        props.info?.archived
                      }
                      onSelect={() =>
                        void host.action(() =>
                          host.call("conversations", "setSteward", {
                            conversationId: props.info!.id,
                            agentId: entry().agentId,
                          }),
                        )
                      }
                    />
                    <ActionItem
                      label={uiText("removeMember")}
                      disabled={
                        props.members.length <= 1 || props.info?.archived
                      }
                      onSelect={() => props.onRemove(entry().agentId)}
                    />
                  </If>
                  <If when={entry().sessionId}>
                    {(session) => (
                      <ActionItem
                        label={uiText("inspectRun")}
                        onSelect={() =>
                          props.onInspect({
                            id: entry().agentId,
                            session: session(),
                          })
                        }
                      />
                    )}
                  </If>
                </ActionMenu>
              </View>
            </View>
            <If
              when={
                entry().sessionId && props.expandedSession === entry().sessionId
              }
            >
              <MemberStepsLedger session={entry().sessionId!} />
            </If>
          </View>
        )}
      </Each>
    </>
  );
}

/**
 * A member's face in a fixed slot. The context is not ringed around it any more: how full it is
 * reads in words on the line under the name (`MemberStats`), as docs/DESIGN.md §17 has the
 * right panel.
 */
function MemberFace(props: { agentId: string }) {
  return (
    <View
      testID="member-face"
      style={{
        width: avatar.lg,
        height: avatar.lg,
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
      }}
    >
      <AgentFace id={props.agentId} size={avatar.md} />
    </View>
  );
}

/**
 * How fast a working member's model writes: the estimate of the generation in flight, else the
 * last generation's measured rate. Its digits roll to each new value (`RollingNumber`); assistive
 * technologies read the whole value.
 */
function MemberRate(props: { session: string }) {
  const host = useHost();
  const c = colors();
  const rate = () =>
    host.section<GenerationRate | null>(`sessions.${props.session}`, "rate");
  return (
    <If when={rate()}>
      {(current) => {
        const estimate = () => current().basis === "estimate";
        const value = () => Math.round(current().tokensPerSec);
        // The unit around the number, as the message places it.
        const [before, after] = uiText("memberRate", { rate: "\u0000" }).split(
          "\u0000",
        );
        const shown = passing();
        void shown.play(fade(1, motion.counter.appear), true);
        // The `≈` stays while it fades out once the rate is measured.
        const mark = passing();
        let wanted = untracked(estimate);
        const marked = signal(wanted);
        effect(() => {
          if (estimate() === wanted) return;
          wanted = estimate();
          if (wanted) {
            marked.set(true);
            void mark.play(fade(1, motion.counter.appear), true);
          } else if (untracked(reduceMotion)) marked.set(false);
          else
            void mark
              .play(fade(0, motion.counter.appear))
              .then(({ finished }) => finished && !wanted && marked.set(false));
        });
        return (
          <View
            testID={`rate:${props.session}`}
            accessibilityLabel={uiText(
              estimate() ? "memberRateAbout" : "memberRate",
              { rate: String(value()) },
            )}
            tooltip={hint(
              uiText(estimate() ? "memberRateEstimate" : "memberRateMeasured"),
              c,
            )}
            style={{ ...row, gap: space[4], flexShrink: 0, ...shown.style() }}
          >
            <Label variant="caption" tone="muted">
              ·
            </Label>
            <View accessibilityElementsHidden style={{ ...row, flexShrink: 0 }}>
              <If when={marked()}>
                <View style={mark.style()}>
                  <Label variant="caption" tone="muted" mono>
                    ≈
                  </Label>
                </View>
              </If>
              <If when={before}>
                <Label variant="caption" tone="muted" mono>
                  {before}
                </Label>
              </If>
              <RollingNumber value={value()} variant="caption" tone="muted" />
              <Label variant="caption" tone="muted" mono>
                {after}
              </Label>
            </View>
          </View>
        );
      }}
    </If>
  );
}

/**
 * What one member's session holds and has spent, on one line: how full the context is, then the
 * tokens and the tool count. The model is a name, not a count, and the one field that can run
 * longer than the row, so it is the line's tooltip (as in the web sidebar's inline stats).
 */
function MemberStats(props: { session: string; model?: string | null }) {
  const host = useHost();
  const c = colors();
  const target = () => `sessions.${props.session}`;
  const context = useContextUsage(() => props.session);
  const spend = (key: keyof MemberSpend) =>
    displaySpend(
      host.section<MemberSpend>(target(), "spend")?.[key],
      formatLocale(),
    );
  const tools = () => host.section<unknown[]>(target(), "tools");
  const model = () =>
    host.section<{ id: string }>(target(), "model")?.id ??
    props.model ??
    uiText("defaultModel");
  const spent = () =>
    `${uiText("memberUsage", {
      input: spend("input"),
      output: spend("output"),
      cache: spend("cache"),
    })} · ${uiText("memberTools", {
      count: tools() ? String(tools()!.length) : "—",
    })}`;
  /** How full the context is, said whole for assistive technologies and a hover. */
  const reading = () => {
    const current = context();
    return current && uiText("contextRing", { detail: current.detail });
  };
  return (
    <View tooltip={hint(model(), c)} style={{ ...row, minWidth: 0 }}>
      <If when={context()}>
        {(current) => (
          <View
            accessibilityLabel={reading()}
            tooltip={hint(reading(), c)}
            style={{ flexShrink: 0 }}
          >
            <Label variant="caption">{current().label}</Label>
          </View>
        )}
      </If>
      <Label variant="caption" tone="muted" lines={1} style={{ flex: 1 }}>
        {context() ? ` · ${spent()}` : spent()}
      </Label>
    </View>
  );
}
