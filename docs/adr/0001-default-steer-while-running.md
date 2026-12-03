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

## 后果

- 新的发送入口必须遵守本 ADR；代码评审时核对 `mode` / `#hand` 是否默认插话。  
- 与 `docs/DESIGN.md` §1「用的时候要感到事情在自己手里」一致：纠偏不必先停再开。

## 现状（2026-12-03）

| 入口 | 约束要求 | 现状 |
| ---- | -------- | ---- |
| 任务评论 | 运行中默认 steer | 已符合（合约 + `runner.#hand`） |
| 群聊：插入到某条回复（`insert-message`） | steer | 已符合（`mode: "steer"`） |
| 群聊：主输入框发信（`composer-draft`） | 默认 steer | 已符合（`mode: "steer"`） |
| 主机 `conversations.send` 省略 `mode` | 默认 steer | 已符合（`mode !== "queue"` 即 join） |
| 乐观 UI / 收件人提示 | 不按排队猜位置；提示插话 | 已符合（`waitsForOf` 对 steer 返回空；文案「插话到当前这一轮」） |

显式「本轮结束后再发」的 UI 开关尚未做：要排队须由调用方传 `mode: "queue"`。

## 依据摘录（Multica，只作对照）

- Chat：`packages/core/api/client.ts` → `steer: options?.queue !== true`  
- 任务评论偏好：`packages/core/issues/stores/comment-composer-store.ts` → `runningAgentReply: "steer"`  
- 文档：`apps/docs/content/docs/chat.zh.mdx`（渠道会话仍排队，产品内 Chat 默认可插话）
