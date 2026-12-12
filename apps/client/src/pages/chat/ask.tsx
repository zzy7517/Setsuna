import type {
  ChatAnswer,
  ChatAsk,
  ChatAskQuestion,
} from "@eta/client-contracts";
import { effect, signal, View } from "nsh";
import {
  colors,
  Field,
  focusRing,
  Label,
  row,
  textFaces,
  textStyle,
} from "../../components";
import { shownWhile } from "../../components/pending";
import { Spinner } from "../../components/spinner";
import { control, icon, opacity, space } from "../../components/tokens";
import { uiText } from "../../i18n";
import { useHost } from "../../services/host";
import { questionLit } from "./approvals";
import { bindCardKeys, CardKeys } from "./card-keys";

const answerWidth = 400;

/**
 * A question the runtime asked in a direct chat (`data.ask`). The answer is
 * `Session.answerQuestion`: the turn is still the runtime's, and it goes on
 * from here.
 */
export function AskCard(props: {
  ask: ChatAsk;
  conversationId: string;
  messageId: string;
  agentId: string | null;
}) {
  const host = useHost();
  const c = colors();
  const type = textFaces();
  const picked = signal<Record<string, string[]>>({});
  const texts = signal<Record<string, string>>({});
  const busy = signal(false);
  const cardId = () => `ask:${props.messageId}`;
  const keyed = () => CardKeys()({ kind: "question", id: cardId() });
  const name = () => host.agent(props.agentId)?.name ?? uiText("agent");
  const instant = () => {
    const question = props.ask.questions[0];
    return (
      props.ask.questions.length === 1 &&
      question !== undefined &&
      (question.options?.length ?? 0) > 0 &&
      !question.multiSelect &&
      !question.allowOther
    );
  };
  const ready = () =>
    props.ask.questions.every((question) => answered(question));
  function selected(id: string): string[] {
    return picked()[id] ?? [];
  }
  function written(id: string): string {
    return texts()[id] ?? "";
  }
  function answered(question: ChatAskQuestion): boolean {
    const choice = selected(question.id);
    const text = written(question.id).trim();
    const options = question.options?.length ?? 0;
    if (options > 0 && !question.allowOther) return choice.length > 0;
    if (options > 0) return choice.length > 0 || text !== "";
    return text !== "";
  }
  function answer(): ChatAnswer {
    const answers: Record<string, { selected?: string[]; text?: string }> = {};
    for (const question of props.ask.questions) {
      const choice = selected(question.id);
      const text = written(question.id).trim();
      answers[question.id] = {
        ...(choice.length === 0 ? {} : { selected: choice }),
        ...(text === "" ? {} : { text }),
      };
    }
    return { kind: "answered", answers };
  }
  async function send(given: ChatAnswer) {
    if (busy()) return;
    busy.set(true);
    try {
      await host.action(() =>
        host.call("conversations", "answerAsk", {
          conversationId: props.conversationId,
          messageId: props.messageId,
          requestId: props.ask.requestId,
          answer: given,
        }),
      );
    } finally {
      busy.set(false);
    }
  }
  function choose(question: ChatAskQuestion, label: string) {
    if (busy()) return;
    if (!question.multiSelect && instant()) {
      void send({
        kind: "answered",
        answers: { [question.id]: { selected: [label] } },
      });
      return;
    }
    picked.update((current) => {
      const had = current[question.id] ?? [];
      const next = question.multiSelect
        ? had.includes(label)
          ? had.filter((one) => one !== label)
          : [...had, label]
        : [label];
      return { ...current, [question.id]: next };
    });
  }
  effect(() => {
    if (!keyed()) return;
    return bindCardKeys({
      enabled: () => !busy(),
      enter: () => {
        if (ready()) void send(answer());
      },
      escape: () => void send({ kind: "declined" }),
      digit: (digit) => {
        const question =
          props.ask.questions.length === 1 ? props.ask.questions[0] : undefined;
        const option = question?.options?.[digit - 1];
        if (question !== undefined && option !== undefined)
          choose(question, option.label);
      },
    });
  });
  return (
    <View
      testID={`ask-${props.messageId}`}
      style={{
        borderWidth: 1,
        borderColor: c().strong,
        backgroundColor: questionLit(cardId()) ? c().warningFill : c().canvas,
      }}
    >
      <View
        style={{
          ...row,
          gap: space[8],
          paddingVertical: space[4],
          paddingHorizontal: space[12],
          backgroundColor: c().overlay,
          borderBottomWidth: 1,
          borderColor: c().border,
        }}
      >
        <Label
          tracking="caps"
          variant="caption"
          tone="warning"
          style={{ textTransform: "uppercase" }}
        >
          {uiText("confirmationRequestCaption")}
        </Label>
        <Label
          tracking="caps"
          variant="caption"
          lines={1}
          style={{ textTransform: "uppercase" }}
        >
          {name()}
        </Label>
      </View>
      <Each of={props.ask.questions}>
        {(question) => (
          <View style={{ paddingHorizontal: space[12], paddingTop: space[8] }}>
            <If when={question().header}>
              {(header) => (
                <Label variant="caption" tone="muted">
                  {header()}
                </Label>
              )}
            </If>
            <Label style={{ paddingVertical: space[4] }}>
              {question().question}
            </Label>
            <View
              style={{
                ...row,
                flexWrap: "wrap",
                gap: space[4],
                paddingBottom: space[8],
              }}
            >
              <Each of={question().options ?? []}>
                {(option) => (
                  <Choice
                    label={option().label}
                    hint={option().description}
                    selected={selected(question().id).includes(option().label)}
                    disabled={busy()}
                    onPress={() => choose(question(), option().label)}
                  />
                )}
              </Each>
            </View>
            <If
              when={
                question().allowOther || (question().options?.length ?? 0) === 0
              }
            >
              <Field
                label={uiText("yourAnswer")}
                value={written(question().id)}
                masked={question().secret}
                onChange={(text) =>
                  texts.update((current) => ({
                    ...current,
                    [question().id]: text,
                  }))
                }
                onSubmit={() => {
                  if (ready()) void send(answer());
                }}
                style={{
                  width: answerWidth,
                  maxWidth: "100%",
                  height: control.md,
                  ...textStyle(type("small")),
                  marginBottom: space[8],
                }}
              />
            </If>
          </View>
        )}
      </Each>
      <View
        style={{
          ...row,
          flexWrap: "wrap",
          gap: space[4],
          paddingHorizontal: space[12],
          paddingBottom: space[12],
        }}
      >
        <If when={!instant()}>
          <Choice
            label={uiText("send")}
            disabled={busy() || !ready()}
            busy={busy()}
            onPress={() => void send(answer())}
          />
        </If>
        <Choice
          label={uiText("giveUp")}
          quiet
          disabled={busy()}
          onPress={() => void send({ kind: "declined" })}
        />
      </View>
    </View>
  );
}

function Choice(props: {
  label: string;
  hint?: string;
  selected?: boolean;
  quiet?: boolean;
  disabled?: boolean;
  busy?: boolean;
  onPress: () => void;
}) {
  const c = colors();
  const waiting = shownWhile(() => !!props.busy);
  const tone = () =>
    props.selected ? "buttonInk" : props.quiet ? "muted" : "ink";
  return (
    <View
      role="button"
      accessibilityLabel={
        props.hint ? `${props.label}. ${props.hint}` : props.label
      }
      accessibilityState={{
        selected: props.selected,
        disabled: props.disabled ?? false,
        busy: props.busy ?? false,
      }}
      onPress={() => {
        if (!props.disabled && !props.busy) props.onPress();
      }}
      hoverStyle={
        props.selected ? undefined : { backgroundColor: c().selected }
      }
      focusVisibleStyle={focusRing(c())}
      style={{
        ...row,
        justifyContent: "center",
        height: control.md,
        paddingHorizontal: space[12],
        borderWidth: 1,
        borderColor: props.selected
          ? c().ink
          : props.quiet
            ? c().border
            : c().strong,
        backgroundColor: props.selected ? c().ink : "transparent",
        opacity: props.disabled ? opacity.disabled : 1,
        cursor: props.disabled ? "default" : "pointer",
      }}
    >
      <Label
        tracking="caps"
        variant="caption"
        tone={tone()}
        style={{ textTransform: "uppercase", opacity: waiting() ? 0 : 1 }}
      >
        {props.label}
      </Label>
      <If when={waiting()}>
        <View
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            left: 0,
            right: 0,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Spinner size={icon.sm} tone={tone()} />
        </View>
      </If>
    </View>
  );
}
