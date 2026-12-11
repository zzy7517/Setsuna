import type {
  AgentUsage,
  DayUsage,
  ModelUsage,
  ProviderUsage,
  UsagePricingStatus,
  UsageTotals,
} from "@eta/client-contracts";
import { effect, signal, View } from "nsh";
import {
  Button,
  Caption,
  colors,
  Label,
  row,
} from "../../components";
import { radius, space, weight } from "../../components/tokens";
import { uiText } from "../../i18n";
import { follow, useHost } from "../../services/host";
import { formatUsd, tokens } from "../tasks/usage";

interface WindowSummary {
  tokens: number;
  cost: number | null;
  requests: number;
  unpriced: number;
}

function sumTotals(items: readonly UsageTotals[]): WindowSummary {
  let tok = 0;
  let cost = 0;
  let requests = 0;
  let unpriced = 0;
  for (const item of items) {
    tok += item.total;
    cost += item.cost;
    requests += item.requests;
    unpriced += item.unpriced ?? 0;
  }
  const hasPriced = requests > unpriced;
  return {
    tokens: tok,
    cost: hasPriced ? cost : null,
    requests,
    unpriced,
  };
}

function utcDayKey(offsetDays = 0): string {
  const d = new Date(Date.now() - offsetDays * 86_400_000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function UsageSettings() {
  const host = useHost();
  const c = colors();
  const refreshing = signal(false);
  const refreshNote = signal<string | undefined>(undefined);

  effect(() => follow(() => "usage"));

  const agents = () => host.section<AgentUsage[]>("usage", "agents") ?? [];
  const days = () => host.section<DayUsage[]>("usage", "days") ?? [];
  const providers = () =>
    host.section<ProviderUsage[]>("usage", "providers") ?? [];
  const models = () => host.section<ModelUsage[]>("usage", "models") ?? [];
  const pricing = () =>
    host.section<UsagePricingStatus>("usage", "pricing");

  const todaySummary = (): WindowSummary => {
    const todayKey = utcDayKey(0);
    const matching = days().filter((d) => d.day === todayKey);
    return sumTotals(matching);
  };

  const weekSummary = (): WindowSummary => {
    const cutoff = utcDayKey(6);
    const matching = days().filter((d) => d.day >= cutoff);
    return sumTotals(matching);
  };

  const monthSummary = (): WindowSummary => sumTotals(days());

  const maxDayTokens = () =>
    Math.max(1, ...days().map((d) => d.total));
  const maxAgentTokens = () =>
    Math.max(1, ...agents().map((a) => a.windows["30d"].total));

  const agentName = (agentId: string | null): string => {
    if (agentId === null) return uiText("usageNoAgent");
    return (
      host.agents().find((a) => a.id === agentId)?.name ?? agentId
    );
  };

  const onRefreshPricing = async () => {
    if (refreshing()) return;
    refreshing.set(true);
    refreshNote.set(undefined);
    try {
      const res = (await host.call("usage", "refreshPricing", {})) as
        | { ok?: boolean; models?: number }
        | undefined;
      if (res?.ok) {
        refreshNote.set(
          uiText("usagePricingUpdated", { count: String(res.models ?? 0) }),
        );
      } else {
        refreshNote.set(uiText("usagePricingFailed"));
      }
    } catch {
      refreshNote.set(uiText("usagePricingFailed"));
    } finally {
      refreshing.set(false);
    }
  };

  const hasAny = () =>
    days().length > 0 ||
    agents().length > 0 ||
    models().length > 0 ||
    providers().length > 0;

  const recentDays = () => days().slice(-14).reverse();

  return (
    <View style={{ padding: space[16], gap: space[16] }}>
      {/* Header + Refresh pricing */}
      <View
        style={{
          ...row,
          justifyContent: "space-between",
          alignItems: "center",
          gap: space[8],
        }}
      >
        <View style={{ gap: space[2] }}>
          <Label weight={weight.strong}>{uiText("usageTitle")}</Label>
          <If when={pricing()}>
            {(p) => (
              <Caption
                tone="muted"
                text={
                  refreshNote() ??
                  uiText("usagePricingCatalog", {
                    count: String(p().models),
                  })
                }
              />
            )}
          </If>
        </View>
        <Button
          label={
            refreshing()
              ? uiText("usageRefreshingPricing")
              : uiText("usageRefreshPricing")
          }
          tone="ghost"
          disabled={refreshing()}
          onPress={() => void onRefreshPricing()}
        />
      </View>

      {/* Three summary windows: Today / 7d / 30d */}
      <View style={{ ...row, gap: space[8] }}>
        <WindowCard label={uiText("usageToday")} summary={todaySummary()} />
        <WindowCard label={uiText("usage7d")} summary={weekSummary()} />
        <WindowCard label={uiText("usage30d")} summary={monthSummary()} />
      </View>

      <If when={!hasAny()}>
        <Caption tone="muted" text={uiText("usageEmpty")} />
      </If>

      {/* Daily bar list */}
      <If when={recentDays().length > 0}>
        <View style={{ gap: space[8] }}>
          <Label variant="small" weight={weight.strong} tone="muted">
            {uiText("usageDaily")}
          </Label>
          <View style={{ gap: space[4] }}>
            <Each of={recentDays()} key={(d) => d.day}>
              {(d) => {
                const pct = () =>
                  Math.max(
                    2,
                    Math.round((d().total / maxDayTokens()) * 100),
                  );
                const hasPriced = () =>
                  d().requests > (d().unpriced ?? 0);
                return (
                  <View style={{ gap: space[2] }}>
                    <View
                      style={{
                        ...row,
                        justifyContent: "space-between",
                        gap: space[8],
                      }}
                    >
                      <Label variant="caption" tone="muted">
                        {d().day}
                      </Label>
                      <Label variant="caption" tone="muted">
                        {`${tokens(d().total)} · ${formatUsd(hasPriced() ? d().cost : null)}`}
                      </Label>
                    </View>
                    <View
                      style={{
                        height: space[4],
                        borderRadius: radius.sm,
                        backgroundColor: c().surface,
                        overflow: "hidden",
                      }}
                    >
                      <View
                        style={{
                          height: space[4],
                          width: `${pct()}%`,
                          backgroundColor: c().blue,
                        }}
                      />
                    </View>
                  </View>
                );
              }}
            </Each>
          </View>
        </View>
      </If>

      {/* By agent */}
      <If when={agents().length > 0}>
        <View style={{ gap: space[8] }}>
          <Label variant="small" weight={weight.strong} tone="muted">
            {uiText("usageByAgent")}
          </Label>
          <View style={{ gap: space[8] }}>
            <Each of={agents()} key={(a) => a.agentId ?? "__none__"}>
              {(a) => {
                const w = () => a().windows["30d"];
                const pct = () =>
                  Math.max(
                    2,
                    Math.round((w().total / maxAgentTokens()) * 100),
                  );
                const hasPriced = () =>
                  w().requests > (w().unpriced ?? 0);
                return (
                  <View style={{ gap: space[4] }}>
                    <View
                      style={{
                        ...row,
                        justifyContent: "space-between",
                        gap: space[8],
                      }}
                    >
                      <Label variant="small" lines={1} style={{ flex: 1 }}>
                        {agentName(a().agentId)}
                      </Label>
                      <Label variant="caption" tone="muted">
                        {`${tokens(w().total)} · ${formatUsd(hasPriced() ? w().cost : null)}`}
                      </Label>
                    </View>
                    <View
                      style={{
                        height: space[4],
                        borderRadius: radius.sm,
                        backgroundColor: c().surface,
                        overflow: "hidden",
                      }}
                    >
                      <View
                        style={{
                          height: space[4],
                          width: `${pct()}%`,
                          backgroundColor: c().blue,
                        }}
                      />
                    </View>
                  </View>
                );
              }}
            </Each>
          </View>
        </View>
      </If>

      {/* By model */}
      <If when={models().length > 0}>
        <View style={{ gap: space[8] }}>
          <Label variant="small" weight={weight.strong} tone="muted">
            {uiText("usageByModel")}
          </Label>
          <View style={{ gap: space[4] }}>
            <Each of={models()} key={(m) => `${m.provider}/${m.model}`}>
              {(m) => {
                const hasPriced = () =>
                  m().requests > (m().unpriced ?? 0);
                const unpriced = () => m().unpriced ?? 0;
                return (
                  <View
                    style={{
                      ...row,
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: space[8],
                      paddingVertical: space[4],
                      borderBottomWidth: 1,
                      borderColor: c().border,
                    }}
                  >
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Label variant="small" lines={1}>
                        {m().model}
                      </Label>
                      <Caption
                        tone="muted"
                        text={`${m().provider} · ${uiText("usageRequests", { count: String(m().requests) })}${unpriced() > 0 ? ` · ${uiText("usageUnpricedCount", { count: String(unpriced()) })}` : ""}`}
                      />
                    </View>
                    <Label variant="caption" tone="muted">
                      {`${tokens(m().total)} · ${formatUsd(hasPriced() ? m().cost : null)}`}
                    </Label>
                  </View>
                );
              }}
            </Each>
          </View>
        </View>
      </If>

      {/* By provider */}
      <If when={providers().length > 0}>
        <View style={{ gap: space[8] }}>
          <Label variant="small" weight={weight.strong} tone="muted">
            {uiText("usageByProvider")}
          </Label>
          <View style={{ gap: space[4] }}>
            <Each of={providers()} key={(p) => p.provider}>
              {(p) => {
                const w30 = () => p().windows["30d"];
                const hasPriced = () =>
                  w30().requests > (w30().unpriced ?? 0);
                return (
                  <View
                    style={{
                      ...row,
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: space[8],
                      paddingVertical: space[4],
                      borderBottomWidth: 1,
                      borderColor: c().border,
                    }}
                  >
                    <Label variant="small">{p().provider}</Label>
                    <Label variant="caption" tone="muted">
                      {`${tokens(w30().total)} · ${formatUsd(hasPriced() ? w30().cost : null)}`}
                    </Label>
                  </View>
                );
              }}
            </Each>
          </View>
        </View>
      </If>
    </View>
  );
}

function WindowCard(props: { label: string; summary: WindowSummary }) {
  const c = colors();
  return (
    <View
      style={{
        flex: 1,
        padding: space[12],
        borderRadius: radius.md,
        borderWidth: 1,
        borderColor: c().border,
        backgroundColor: c().surface,
        gap: space[4],
      }}
    >
      <Caption tone="muted" text={props.label} />
      <Label weight={weight.strong}>
        {uiText("usageTok", { count: tokens(props.summary.tokens) })}
      </Label>
      <Caption tone="muted" text={formatUsd(props.summary.cost)} />
      <If when={props.summary.unpriced > 0}>
        <Caption
          tone="muted"
          text={uiText("usageUnpricedCount", {
            count: String(props.summary.unpriced),
          })}
        />
      </If>
    </View>
  );
}
