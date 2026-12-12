import type {
  BoardTaskView,
  InboxItemView,
  InteractionView,
} from "@eta/client-contracts";
import { mount, signal, Text, UrlScheme, View } from "nsh";
import { Button } from "../../src/components";
import { Island } from "../../src/components/island";
import { rowFocus } from "../../src/services/inbox-trail";
import {
  createNotificationPreferences,
  NotificationPreferences,
} from "../../src/services/notification-preferences";

/*
 * The island (docs/DESIGN.md §17), drawn from data as the host sends it, picked by the opening URL:
 * eta://fixture/busy       a question, a row for the person to review, and one task running;
 * eta://fixture/finishing  one task running and nothing else, to watch it stop;
 * eta://fixture/phone      the same as busy, on a phone;
 * eta://fixture/quiet      nothing waits and nothing runs.
 *
 * Pressing writes what it opened under the line, and "Finish the run" stops the running task, so a
 * test reads the press and the moment rather than the component's own state.
 */

const now = 1_000_000;

const question: InteractionView = {
  id: "q1",
  sessionId: "session-1",
  questionId: "tool-1",
  agentId: "ada",
  conversationId: "chat-1",
  replyId: "m-42",
  prompt: "Which changelog?",
  options: ["Keep it", "Cut it"],
  multi: false,
  status: "pending",
  answer: null,
  revision: 1,
  createdAt: now - 500,
  updatedAt: now - 500,
};

const reviewRow: InboxItemView = {
  id: "row-1",
  taskId: "task-9",
  kind: "review",
  unread: true,
  archived: false,
  snoozeUntil: null,
  held: 0,
  woke: null,
  title: "Row r1",
  number: 7,
  detail: "",
  status: null,
  actorAgentId: "ada",
  conversationId: "chat-1",
  messageId: null,
  at: now - 1_000,
};

const runningTask: BoardTaskView = {
  id: "task-11",
  number: 11,
  title: "Write the island",
  status: "in_progress",
  createdBy: { kind: "agent", agentId: "ada" },
  assigneeAgentId: null,
  conversationId: "chat-1",
  runStatus: "running",
  runStartedAt: now - 100,
  comments: 0,
  createdAt: 0,
  updatedAt: now - 100,
};

const scenario = UrlScheme.url()?.replace("eta://fixture/", "") ?? "";
const quiet = scenario === "quiet";
const alone = scenario === "finishing";
const questions = () => (quiet || alone ? [] : [question]);
const rows = () => (quiet || alone ? [] : [reviewRow]);
const starting = (): BoardTaskView[] => (quiet ? [] : [runningTask]);

function App() {
  const notes = createNotificationPreferences();
  const opened = signal("");
  const tasks = signal<BoardTaskView[]>(starting());
  /** The task its page has open; "Watch the task" puts task-11 there. */
  const watching = signal("");
  /** Whether the host is answering; the two buttons below take it away and bring it back. */
  const live = signal(true);
  const finish = () =>
    tasks.set(
      tasks().map((one) => ({
        ...one,
        status: "in_review" as const,
        runStatus: "completed" as const,
      })),
    );
  return (
    <NotificationPreferences.Provider value={notes}>
      <View style={{ flex: 1 }}>
        <Island
          phone={scenario === "phone"}
          questions={questions}
          inbox={rows}
          tasks={() => tasks()}
          watching={() => watching()}
          connected={() => live()}
          onOpenConversation={(id) => opened.set(`conversation ${id}`)}
          onOpenTask={(id) => opened.set(`task ${id}`)}
          onOpenInbox={() => opened.set("inbox")}
          onOpenTasks={() => opened.set("tasks")}
        />
        {/* The line floats at the top of the window, so the controls sit under it. */}
        <View style={{ paddingTop: 240, gap: 8 }}>
          <Button label="Finish the run" onPress={finish} />
          <Button
            label="Watch the task"
            onPress={() => watching.set("task-11")}
          />
          <Button label="Lose the host" onPress={() => live.set(false)} />
          <Button label="Reconnect" onPress={() => live.set(true)} />
          {/* The switch is this device's and is read from storage, so it is said here to be waited on. */}
          <Text>{notes.island() ? "island on" : "island off"}</Text>
          <Text>{opened()}</Text>
          {/* Where a chat should land: a question's reply, as the inbox's own rows leave it. */}
          <Text>{rowFocus() ?? ""}</Text>
        </View>
      </View>
    </NotificationPreferences.Provider>
  );
}

mount(() => <App />);
