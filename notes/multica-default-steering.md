# Multica：群聊 / 任务聊天是否默认 steering

Multica **不在**本 Yuki worktree（许可证也不允许 vendor 其代码）。结论对照本机检出：`/data/test/multica`（`multica-ai/multica`，remote `origin`）。

结论：**产品内 Chat 与任务评论，在智能体正在跑且运行时支持插话时，默认都是 steering（插话到当前运行）**；设置可改。**外部渠道群聊（Slack / Lark 等）不是**，仍走排队。

## 1. 产品内 Chat（普通聊天）

- API 客户端默认 `steer: true`，只有显式 `queue: true` 才关掉：
  - `packages/core/api/client.ts` → `sendChatMessage`：`steer: options?.queue !== true`
  - 移动端同样：`apps/mobile/data/api.ts`
- UI：回复进行中、无附件 / skill、运行时支持时，提示为「插话到当前运行」；否则「本轮结束后开始」（排队）。
- 文档：`apps/docs/content/docs/chat.zh.mdx`「回复还没结束时继续发消息」；明确说旧客户端与 **Slack、Lark 等渠道会话保持排队**。

## 2. 任务评论（Issue 时间线）

- 个人偏好 `runningAgentReply` **默认 `"steer"`**（localStorage `multica_comment_composer`）：
  - `packages/core/issues/stores/comment-composer-store.ts`
  - 设置文案：设置 → 偏好 →「回复正在运行的智能体时」→ 默认「插话到当前运行」
- 解析逻辑：`resolveRecipientAction` 在 `steerByDefault` 且可选时选 `steer`（`packages/core/issues/run-steering.ts`）。
- 作用范围（在偏好仍为 steer 时）：
  - **顶层评论**：只对「没有自己线程」的运行默认插话（`!task.trigger_comment_id`，即指派触发的那轮），见 `comment-input.tsx` 的 `steerTopLevelByDefault`。
  - **线程内回复**：默认插话该线程对应的那轮运行（`steerThreadRunByDefault`）。
- 条件：运行中、runtime 声明 `task-supplement-v1`、`can_supplement`、纯文本无附件；否则退回「本轮结束后开始」等。

## 3. 「群聊」若指外部 IM 群

文档写明：**渠道群聊不默认 steering**，继续用原来的排队行为（`chat.zh.mdx`）。

## 对照 Yuki

Yuki 任务评论在运行中会走 `#hand` → `sessions.steer`（`apps/host/src/tasks/runner.ts`）；群聊发消息有 `mode: "steer"|"queue"`。Multica 产品内 Chat / 任务评论的产品默认与「运行中插话」一致；渠道群聊例外。
