# ADR-0001：群聊与任务聊天在运行中默认 steering

- 状态：Accepted
- 日期：2026-12-03
- 相关：任务 #19；对照 Multica（本机 `/data/test/multica`，不在本仓库）

## 背景

人在智能体还在跑时继续说话，有两种送达方式：

- **steering（插话）**：把话送进当前这一轮，智能体在下一步边界读到，继续原来的任务。
- **queue（排队 / 本轮后再说）**：等当前轮结束，再开一轮（或并进下一轮的输入）。

Multica 产品内 Chat 与任务评论在可插话时**默认 steer**（偏好 `runningAgentReply` 默认 `"steer"`；Chat API 默认 `steer: true`，显式 Queue 才关掉）。Yuki 需要对齐这条产品预期，并写成约束，避免各入口各自选 `mode`。

## 决定

**群聊（conversation）与任务聊天（task comment），在目标智能体有正在进行、且可插话的一轮时，默认 steering；排队是显式选择，不是默认。**

细则：

1. **群聊**  
   - 对正在回复、且会话可 join 的成员，发送默认 `mode: "steer"`。  
   - 用户显式选择「本轮结束后再发 / 排队」时才用 `mode: "queue"`。  
   - 插不进去（轮次已结束、运行时拒收）时，退回为新的一轮回复，话不丢——主机已有这条退路（`conversations/engine.ts`）。

2. **任务评论**  
   - 任务上有进行中的运行：评论进入该运行的会话并 steer（合约已写明：`packages/client-contracts/src/tasks.ts` 的 `comment`；主机 `tasks/runner.ts` 的 `#hand`）。  
   - 没有运行、任务仍可做：评论唤醒执行者开续跑，不是「只记一笔」。  
   - 不可再做的状态（`backlog` / `done` / `cancelled`）只记录，不唤醒。

3. **不能 steer 时**（无进行中的轮、运行时不支持、带上当前路径无法随 steer 送达的附件等）退到排队或续跑；不得静默丢弃用户的话。

4. **默认可改入口**（若以后做设置）：只改变「未选手动选项时」的默认；单条消息发送前仍可改。缺省出厂值必须是 steer，与 Multica 一致。

## 不做

- 不为对齐而 vendor Multica 代码（许可证不允许）。  
- 不把外部 IM 渠道群聊（若以后接入）自动当成默认 steer；渠道行为单独定 ADR。  
- 不要求所有运行时都能插话；不支持时走第 3 条退路即可。

## 运行时是否真能插话（Yuki 现在的三条接入）

产品层一律**尝试** steer；能不能进当前轮，取决于会话上有没有 `session.steer`（`apps/host/src/sessions/index.ts`：成员缺失则返回 `false`）。失败时群聊退成新回复、任务评论进 `pending` 等下一轮——话不丢。

| 接入 | 实现位置 | 能否 mid-turn steer |
| ---- | -------- | ------------------- |
| **oar**（`@botiverse/oar` 的 `defaultRuntimes`） | 主机经 oar 开 Claude / Codex / Pi 等 | **视具体 CLI**：Claude、Codex、Pi 有 `steer`；Qwen 等没有；OpenCode 要安装声明 steering。以会话成员为准，不按名字猜。 |
| **cursor**（Yuki 自写 CLI 适配器） | `packages/runtimes/src/cursor-cli.ts` | **不能**：适配器只声明 `queue`，没有 `steer` 成员。oar 另有 `@cursor/sdk` 运行时支持 steer，Yuki **没用那条**，用的是 CLI。 |
| **mistral / vibe** | `packages/runtimes/src/vibe-cli.ts`（`vibe-acp`） | **不能**：同样只有 `queue`，没有 `steer`。 |

因此：**不是所有 agent 都能真正插进当前轮**；Cursor CLI 与 Mistral Vibe 上，默认 `mode: "steer"` 会失败并退到「新开一轮 / 等下一轮」。这与本 ADR「不要求全体支持、要有退路」一致；若要对齐产品文案（忙时仍写「插话到当前这一轮」），后续可按会话是否暴露 `steer` 改提示。

## 后果

- 新的发送入口必须遵守本 ADR；代码评审时核对 `mode` / `#hand` 是否默认插话。  
- 与 `docs/DESIGN.md` §1「用的时候要感到事情在自己手里」一致：纠偏不必先停再开。  
- 给 Cursor / Vibe 补原生 steer，或改用 oar 的 Cursor SDK 运行时，是单独的能力工作，不在本 ADR 的「默认尝试 steer」范围内。

## 现状（2026-12-03）

| 入口 | 约束要求 | 现状 |
| ---- | -------- | ---- |
| 任务评论 | 运行中默认 steer | 已符合（合约 + `runner.#hand`） |
| 群聊：插入到某条回复（`insert-message`） | steer | 已符合（`mode: "steer"`） |
| 群聊：主输入框发信（`composer-draft`） | 默认 steer | 已符合（`mode: "steer"`） |
| 主机 `conversations.send` 省略 `mode` | 默认 steer | 已符合（`mode !== "queue"` 即 join） |
| 乐观 UI / 收件人提示 | 不按排队猜位置；提示插话 | 已符合（`waitsForOf` 对 steer 返回空；文案「插话到当前这一轮」） |
| 各运行时都能 mid-turn 插话 | 不要求；失败有退路 | oar 部分可以；Yuki 的 Cursor CLI / Vibe **不能**（见上表） |

显式「本轮结束后再发」的 UI 开关尚未做：要排队须由调用方传 `mode: "queue"`。

## 依据摘录（Multica，只作对照）

- Chat：`packages/core/api/client.ts` → `steer: options?.queue !== true`  
- 任务评论偏好：`packages/core/issues/stores/comment-composer-store.ts` → `runningAgentReply: "steer"`  
- 文档：`apps/docs/content/docs/chat.zh.mdx`（渠道会话仍排队，产品内 Chat 默认可插话）
