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

## 运行时是否真能插话（三条接入）

产品层一律**尝试** steer；主机能不能真正插进当前轮，看会话上有没有 `session.steer`（`apps/host/src/sessions/index.ts`：成员缺失则 `false`）。失败时群聊退成新回复、任务评论进 `pending`——话不丢。

**先分清三层，勿把「Yuki 适配器没接线」说成「CLI / 协议不支持」。**

| 接入 | 产品 / CLI 是否支持 mid-turn 插话 | Yuki 适配器现状 |
| ---- | -------------------------------- | --------------- |
| **oar**（`defaultRuntimes`） | 视具体 CLI：Claude / Codex / Pi 等有原生 steer；Qwen 等没有。以会话是否暴露 `session.steer` 为准。 | 已接线（有 `steer` 的运行时可用）。 |
| **cursor**（`cursor-cli.ts`） | **支持。** 交互 CLI：`Enter` 在安全边界把排队消息送进当前轮，再 `Enter` 才打断（[CLI changelog v2026.08.11](https://cursor.com/docs/cli/changelog)；[Agent overview](https://cursor.com/docs/agent/overview)）。无less `--print`：无独立 stdin 插话通道，Multica 用 `postToolUse` / `postToolUseFailure` hook 的 `additional_context` 注入（Cursor ≥ 2026.10.14 已验证）。oar 的 `@cursor/sdk` 运行时亦有 steer，Yuki 未走那条。 | **未接线**：只声明 `queue`，没有 `steer`；忙时只排队到下一轮新进程。 |
| **mistral / vibe**（`vibe-cli.ts` → `vibe-acp`） | **交互 CLI 支持。** 文档：[Work with the CLI](https://docs.mistral.ai/vibe/code/cli/work-with-cli)——运行中 `Enter` 先排队，空输入再 `Enter` 把队列交给当前轮（文案即 steer）。原生程序面是 app_server 的 `turn/steer`。Yuki 走的 ACP：`vibe-acp` 的 `session/prompt` 落到 `turn/start`；轮次已在跑时 `act` 会拒，**不会**自动改成 `turn/steer`。ACP 协议侧：v2 允许运行中再发 `session/prompt`（不得仅因 busy 拒）；显式 `delivery: steer \| queue` 仍是 [RFD](https://github.com/agentclientprotocol/agent-client-protocol/pull/1261)，未普遍落地。 | **未接线**：只声明 `queue`；适配器在本地对忙轮直接 `busy`，连第二帧 `session/prompt` 都不发。 |

**结论（更正此前「Cursor / Vibe 不能 steer」的说法）：**

1. 用户在交互 CLI 里能插话——文档与产品行为都成立。  
2. Yuki 当前默认 `mode: "steer"` 在 **Cursor CLI / Vibe ACP 适配器上仍会失败并退路**，因为适配器没暴露 `session.steer`，也没接上 headless / ACP 各自的插话通道。  
3. 补齐是单独的能力工作：Cursor → hooks（或 SDK）；Vibe → 把 steer 接到 `turn/steer`（改 ACP 桥或换 app_server），而不是再断言「CLI 不支持」。

## 后果

- 新的发送入口必须遵守本 ADR；代码评审时核对 `mode` / `#hand` 是否默认插话。  
- 与 `docs/DESIGN.md` §1「用的时候要感到事情在自己手里」一致：纠偏不必先停再开。  
- 给 Cursor / Vibe **接线**原生插话，是能力工作；不改变本 ADR「默认尝试 steer、失败有退路」的产品约束。

## 现状（2026-12-03）

| 入口 | 约束要求 | 现状 |
| ---- | -------- | ---- |
| 任务评论 | 运行中默认 steer | 已符合（合约 + `runner.#hand`） |
| 群聊：插入到某条回复（`insert-message`） | steer | 已符合（`mode: "steer"`） |
| 群聊：主输入框发信（`composer-draft`） | 默认 steer | 已符合（`mode: "steer"`） |
| 主机 `conversations.send` 省略 `mode` | 默认 steer | 已符合（`mode !== "queue"` 即 join） |
| 乐观 UI / 收件人提示 | 不按排队猜位置；提示插话 | 已符合（`waitsForOf` 对 steer 返回空；文案「插话到当前这一轮」） |
| 各运行时都能 mid-turn 插话 | 不要求；失败有退路 | oar 部分已接线；Cursor / Vibe **产品支持、Yuki 适配器未接线**（见上表） |

显式「本轮结束后再发」的 UI 开关尚未做：要排队须由调用方传 `mode: "queue"`。

## 依据摘录（Multica，只作对照）

- Chat：`packages/core/api/client.ts` → `steer: options?.queue !== true`  
- 任务评论偏好：`packages/core/issues/stores/comment-composer-store.ts` → `runningAgentReply: "steer"`  
- 文档：`apps/docs/content/docs/chat.zh.mdx`（渠道会话仍排队，产品内 Chat 默认可插话）
