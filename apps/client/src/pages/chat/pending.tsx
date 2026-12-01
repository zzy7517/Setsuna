import type {
  BoardTaskStatus,
  CaptainOperationView,
  InteractionView,
  RoutineSummary,
} from "@eta/client-contracts";
import type { Layout } from "../../components";
import { signal, View } from "nsh";
import {
  Caption,
  colors,
  grow,
  Header,
  Icon,
  Label,
  Modal,
  row,
  RowChevron,
  SmoothScroll,
} from "../../components";
import { AgentFace } from "../../components/agent-face";
import { EmptyState } from "../../components/empty-state";
import { ListSkeleton } from "../../components/loading-skeleton";
import { CloseButton } from "../../components/navigation-buttons";
import { StatusDot } from "../../components/status-dot";
import { avatar, control, icon, space, weight } from "../../components/tokens";
import { uiText } from "../../i18n";
import { CaptainFace } from "../../navigation/captain";
import { follow, relativeTime, useHost } from "../../services/host";
import { useLoadState } from "../../services/load-status";
import { TaskGlyph, taskNeedsAttention } from "../tasks/status";
import { Proposal, Question } from "./approvals";

/** The question dialog, and Captain's proposal as a phone sheet. */
const questionDialogHeight = 476;
const proposalSheetHeight = 620;

/** What waits for you: a phone's row and section heading. */
const phoneRowHeight = 56;
const phoneSectionHeight = 32;

export function QuestionDialog(props: {
  item: InteractionView;
  phone: boolean;
  onClose: () => void;
  onConversation?: () => void;
  onSource?: () => void;
}) {
  const host = useHost();
  const name = () => host.agent(props.item.agentId)?.name ?? uiText("agent");
  return (
    <Modal
      title={uiText("questionFromWithCount", { value1: name() })}
      height={questionDialogHeight}
      phone={props.phone}
      sheet={props.phone}
      hideHeader
      overPhoneNavigation
      onClose={props.onClose}
    >
      <View
        style={{
          ...row,
          height: control.touch,
          paddingLeft: space[16],
          paddingRight: space[8],
          gap: space[8],
          flexShrink: 0,
        }}
      >
        <AgentFace id={props.item.agentId} size={avatar.md} />
        <Label weight={weight.strong} style={{ flex: 1 }}>
          {uiText("questionFromWithCount", { value1: name() })}
        </Label>
        <CloseButton
          size={control.lg}
          iconSize={icon.md}
          onPress={props.onClose}
        />
      </View>
      <Question
        item={props.item}
        sheet
        onDone={props.onClose}
        onConversation={props.onConversation}
        onSource={props.onSource}
      />
    </Modal>
  );
}

/** The Pending page: everything that waits for the user across the host, each row opening its
 * question, proposal or task. (A conversation's own questions are answered in its panel.) */
export function Pending(props: {
  layout: Layout;
  onTask?: (id: string) => void;
  onRoutines?: (id?: string) => void;
  onConversation?: (id: string) => void;
}) {
  const host = useHost();
  const c = colors();
  const chosenId = signal("");
  const chosen = () => host.pending().find((entry) => entry.id === chosenId());
  const proposalId = signal("");
  const phone = () => props.layout === "phone";
  follow(() => "routines");
  const load = useLoadState({ targets: () => ["inbox", "tasks"] });
  /** Nothing waits for the user: or not yet known, or it did not load. */
  function Nothing() {
    return (
      <EmptyState
        size="page"
        status={load.shown()}
        loading={<ListSkeleton label={uiText("loadingPending")} />}
        error={{
          title: uiText("pendingDidNotLoad"),
          description: load.why(),
          retry: load.retry,
          retrying: load.retrying(),
        }}
        empty={{
          art: "done",
          title: uiText("nothingIsWaitingForYou"),
          description: uiText("nothingIsWaitingForYouDescription"),
        }}
      />
    );
  }
  const items = () => host.pending();
  const operations = () =>
    host.list<CaptainOperationView>("captain", "operations");
  const proposals = () =>
    operations().filter((op) => op.requiresApproval && op.status === "pending");
  const proposal = () => operations().find((op) => op.id === proposalId());
  const reviews = () => host.tasks().filter((item) => taskNeedsAttention(item));
  const routines = () => host.list<RoutineSummary>("routines");
  const reports = () =>
    routines().filter((item) => item.unseenReports || item.unseenFailures);
  function PendingRow(props: {
    title: string;
    detail: string;
    agent?: string | null;
    task?: BoardTaskStatus;
    routines?: boolean;
    strong?: boolean;
    when?: number;
    attention?: boolean;
    first?: boolean;
    onPress: () => void;
  }) {
    return (
      <View
        role="button"
        accessibilityLabel={props.title}
        onPress={props.onPress}
        hoverStyle={{ backgroundColor: c().selected }}
        style={{
          ...row,
          minHeight: phoneRowHeight,
          paddingLeft: space[16],
          paddingRight: space[12],
          gap: space[12],
          borderTopWidth: props.first ? 1 : 0,
          borderBottomWidth: 1,
          borderColor: c().border,
          cursor: "pointer",
        }}
      >
        <View
          style={{ width: control.md, alignItems: "center", flexShrink: 0 }}
        >
          <If when={props.agent}>
            <AgentFace id={props.agent} size={avatar.md} />
          </If>
          <If when={props.task}>
            <TaskGlyph status={props.task!} size={icon.md} />
          </If>
          <If when={props.routines}>
            <Icon name="routines" size={icon.lg} />
          </If>
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
          <Label
            weight={props.strong ? weight.strong : weight.regular}
            lines={1}
          >
            {props.title}
          </Label>
          <Label variant="caption" tone="muted" lines={1}>
            {props.detail}
          </Label>
        </View>
        <If when={props.attention}>
          <StatusDot color={props.routines ? c().red : c().blue} />
        </If>
        <If when={props.when}>
          <Label
            variant="caption"
            tone="muted"
            lines={1}
            style={{ textAlign: "right", flexShrink: 0 }}
          >
            {relativeTime(props.when!)}
          </Label>
        </If>
        <RowChevron />
      </View>
    );
  }
  /** A phone section's 30pt caption: the label, then its count. */
  function PhoneSection(props: {
    label: string;
    count: number;
    gap?: boolean;
  }) {
    return (
      <View
        style={{
          ...row,
          height: phoneSectionHeight,
          gap: space[4],
          paddingHorizontal: space[16],
          marginTop: props.gap ? space[8] : 0,
          flexShrink: 0,
        }}
      >
        <Caption text={props.label} />
        <Label variant="caption" tone="muted">
          {props.count}
        </Label>
      </View>
    );
  }
  return (
    <View style={{ ...grow, backgroundColor: c().canvas }}>
      <Header title={uiText("pending")} layout={props.layout}>
        <Label variant="caption" tone="muted">
          {uiText("waitingForYou", {
            value1: items().length + proposals().length + reviews().length,
          })}
        </Label>
      </Header>
      <If
        when={phone()}
        else={
          <If
            when={
              items().length +
                proposals().length +
                reviews().length +
                (props.onRoutines ? reports().length : 0) >
              0
            }
            else={<Nothing />}
          >
            <SmoothScroll style={grow}>
              <View style={{ gap: space[8], padding: space[12] }}>
                <Each of={items()} key={(entry) => entry.id}>
                  {(entry) => <Question item={entry()} />}
                </Each>
                <Each of={proposals()} key={(op) => op.id}>
                  {(op) => <Proposal operation={op()} />}
                </Each>
                <If when={reviews().length}>
                  <Caption
                    text={uiText("tasksToCheck", {
                      length: reviews().length,
                    })}
                  />
                  <Each of={reviews()} key={(item) => item.id}>
                    {(item) => (
                      <PendingRow
                        title={`#${item().number} ${item().title}`}
                        detail={
                          item().status === "blocked"
                            ? uiText("prerequisiteCancelledDecide")
                            : uiText("inReviewReview")
                        }
                        task={item().status}
                        onPress={() => props.onTask?.(item().id)}
                      />
                    )}
                  </Each>
                </If>
                <If when={props.onRoutines && reports().length}>
                  <Caption
                    text={uiText("routines", { length: reports().length })}
                  />
                  <Each of={reports()} key={(routine) => routine.id}>
                    {(routine) => (
                      <PendingRow
                        title={routine().name}
                        detail={
                          routine().unseenFailures
                            ? uiText("failedWithCount", {
                                unseenFailures: routine().unseenFailures,
                              })
                            : uiText("newReport", {
                                unseenReports: routine().unseenReports,
                              })
                        }
                        routines
                        attention={routine().unseenFailures > 0}
                        onPress={() => props.onRoutines?.(routine().id)}
                      />
                    )}
                  </Each>
                </If>
              </View>
            </SmoothScroll>
          </If>
        }
      >
        <SmoothScroll style={grow} scrollbar={false}>
          <If when={items().length + proposals().length}>
            <PhoneSection
              label={uiText("confirmationRequestCaption")}
              count={items().length + proposals().length}
            />
          </If>
          <Each of={items()} key={(entry) => entry.id}>
            {(entry, index) => (
              <PendingRow
                title={entry().prompt}
                detail={uiText("questionFrom", {
                  value1: host.agent(entry().agentId)?.name ?? uiText("agent"),
                  value2: entry().conversationId
                    ? ` · ${
                        host.conversation(entry().conversationId)?.name ??
                        uiText("conversation")
                      }`
                    : "",
                })}
                agent={entry().agentId}
                attention
                first={index() === 0}
                when={entry().createdAt}
                onPress={() => chosenId.set(entry().id)}
              />
            )}
          </Each>
          <Each of={proposals()} key={(item) => item.id}>
            {(item, index) => (
              <PendingRow
                title={String(
                  item().payload.title ??
                    item().payload.name ??
                    item().kind.replaceAll("_", " "),
                )}
                detail={uiText("proposalFromCaptain")}
                agent={host.captain()?.id}
                attention
                first={index() === 0 && !items().length}
                when={item().createdAt}
                onPress={() => proposalId.set(item().id)}
              />
            )}
          </Each>
          <If when={reviews().length}>
            <PhoneSection
              label={uiText("tasks2")}
              count={reviews().length}
              gap={items().length + proposals().length > 0}
            />
          </If>
          <Each of={reviews()} key={(item) => item.id}>
            {(item, index) => (
              <PendingRow
                title={`#${item().number} ${item().title}`}
                detail={`${uiText(
                  item().status === "blocked"
                    ? "taskNeedsDecision"
                    : "forYouToCheck2",
                )}${
                  item().conversationId
                    ? ` · ${
                        host.conversation(item().conversationId)?.name ??
                        uiText("conversation")
                      }`
                    : ""
                }`}
                task={item().status}
                attention
                first={index() === 0}
                when={item().updatedAt}
                onPress={() => props.onTask?.(item().id)}
              />
            )}
          </Each>
          <PendingRow
            title={uiText("routines2")}
            routines
            strong
            detail={uiText("routinesNewReportsFailures", {
              length: routines().length,
              reduce: routines().reduce(
                (sum, item) => sum + item.unseenReports,
                0,
              ),
              value3: routines().reduce(
                (sum, item) => sum + item.unseenFailures,
                0,
              ),
            })}
            attention={routines().some((item) => item.unseenFailures > 0)}
            first={!reviews().length}
            onPress={() => props.onRoutines?.()}
          />
          <If
            when={!items().length && !proposals().length && !reviews().length}
          >
            <Nothing />
          </If>
        </SmoothScroll>
      </If>
      <If when={chosen()}>
        {(entry) => (
          <QuestionDialog
            item={entry()}
            phone={phone()}
            onClose={() => chosenId.set("")}
            onConversation={
              entry().conversationId && props.onConversation
                ? () => props.onConversation!(entry().conversationId!)
                : undefined
            }
          />
        )}
      </If>
      <If when={proposal()}>
        {(entry) => (
          <Modal
            title={uiText("proposalFromCaptain")}
            height={phone() ? proposalSheetHeight : undefined}
            phone={phone()}
            sheet={phone()}
            hideHeader
            overPhoneNavigation
            onClose={() => proposalId.set("")}
          >
            <View
              style={{
                ...row,
                height: control.touch,
                paddingLeft: space[16],
                paddingRight: space[8],
                gap: space[8],
                flexShrink: 0,
              }}
            >
              <CaptainFace size={avatar.md} />
              <Label weight={weight.strong} style={{ flex: 1 }}>
                {uiText("proposalFromCaptain")}
              </Label>
              <CloseButton
                size={control.lg}
                iconSize={icon.md}
                onPress={() => proposalId.set("")}
              />
            </View>
            <Proposal
              operation={entry()}
              sheet
              onConversation={
                typeof entry().payload.originConversationId === "string" &&
                props.onConversation
                  ? () =>
                      props.onConversation!(
                        entry().payload.originConversationId as string,
                      )
                  : undefined
              }
            />
          </Modal>
        )}
      </If>
    </View>
  );
}
