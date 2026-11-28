# Setsuna

多智能体工作台：几个智能体在一个群聊里分工协作，每个智能体跑在真实的编码 CLI 上（Claude Code、Codex、Pi……）。

- **以 [oar](https://github.com/botiverse/oar) 为基座**：主机自己不写 agent loop，每个智能体就是一段由 oar 驱动的 CLI 会话。
- **客户端是一套 [nsh](https://github.com/longbridge/nsh) 应用**（TypeScript / TSX）：网页、桌面、手机同一份代码。
- **协议与客户端来自 [eta](https://github.com/0xfe-project/eta)**（MIT）：一条 WebSocket 上的调用、状态与事件；群聊、成员、上下文读数都是它的交互。来源与改动见 [VENDORED.md](VENDORED.md)。

当前是第一期：主机和网页客户端可用，能建智能体、选目录、建会话、群聊、流式回复、停止、重启恢复、令牌门禁。看板与任务管理、附件、原生端打包在后面（见[已知限制与路线](#已知限制与路线)）。

## 它怎么工作

```text
 浏览器 / 桌面 / 手机                 一个进程，一个数据目录                     机器上装好的编码 CLI
┌──────────────────────┐   WebSocket   ┌──────────────────────────────┐             ┌──────────────┐
│  apps/client         │    /ws        │  apps/host（Node 24）        │             │ Claude Code  │
│  一个 nsh（TSX）应用  │ ◀──────────▶ │  门禁 · 管道 · 会话引擎       │    oar      │ Codex        │
│                      │  调用/状态/事件 │  SQLite：agents/会话/消息/用量 │ ◀────────▶  │ Pi           │
└──────────────────────┘               │                              │  启动、喂对话、 │ …            │
                                       └──────────────────────────────┘  收回事件     └──────────────┘
```

| 目录          | 是什么                                                                                                                 |
| ------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `apps/host`   | 主机。监听一个端口：`/ws` 是给客户端的那条 WebSocket，`/` 是打包好的网页客户端。                                       |
| `apps/client` | 客户端，eta 的 nsh 客户端原样搬来，按主机的能力裁剪界面，换成 Setsuna 的名字和图标，去掉了内置字体。                   |
| `packages/`   | 从 eta 原样搬来的三个包：`client-contracts`（数据形状）、`client-wire-proto`（帧格式）、`places`（找目录、克隆仓库）。 |
| `scripts/`    | `nsh.mjs`（nsh 命令行包装）、`client-assets.mjs`（图标）、`vendor/`（eta 的原始脚本，留作对照）。                      |

几个约定：

- **客户端只画主机提供的东西。** 连上时主机在 `hello` 里列出能调用的操作；没有的就不登记，客户端对应的位置也就不出现（看板、任务、Captain、插件……）。
- **一个会话就是一个群。** 成员各有一条到运行时的会话；发消息时勾选谁来读，被 `@` 到的成员会被唤醒。
- **智能体之间靠 `@名字` 互相唤醒**：一条回复的行首写了 `@Bob`，Bob 就接着发言（eta 给智能体一个 `mention` 工具，oar 下的运行时有自己的工具，所以用文本里的名字）。
- **主机写的失败原因是一句给人看的话**（"Codex was rate limited by its model service. Wait a little, then retry."），运行时自己的原话留在主机日志和那一行数据的 `error` 里——客户端的规则是时间线上不出现状态码和堆栈。

## 快速开始

需要：Node 24（`pnpm` 会按 `package.json` 的 `devEngines` 自动下载，不用手动装）、pnpm；机器上至少装了一个编码 CLI 并且已登录。

```sh
pnpm install
pnpm build:web     # 打包网页客户端 → apps/client/dist/Setsuna
pnpm start         # 主机：http://127.0.0.1:8788 ，数据在 ~/.setsuna
```

在这台机器的浏览器里打开 **http://127.0.0.1:8788** 即可。人在别的机器上时见[从其他设备访问](#从其他设备访问)。

主机的参数（`pnpm start --help`）：

| 参数                   | 作用                                                                  |
| ---------------------- | --------------------------------------------------------------------- |
| `--port <n>`           | 端口，默认 8788                                                       |
| `--host <addr>`        | 监听的网卡，默认只监听 `127.0.0.1`；监听到别的地址时令牌门禁自动打开  |
| `--data-dir <dir>`     | 数据目录，默认 `~/.setsuna`                                           |
| `--token-file <file>`  | 令牌文件；给了它，即使在回环地址上也要令牌                            |
| `--web-dir <dir>`      | 要在 `/` 上提供的网页客户端，默认本仓库里 `apps/client/dist/<名字>`   |
| `--allow-origin <url>` | 允许打开这条 WebSocket 的另一个来源（开发时客户端 dev server 的地址） |

关于 nsh：客户端用 nsh `0.7.1` 构建。Linux x64 上如果机器没有 nsh，`scripts/nsh.mjs` 会从 nsh 的 release 下载固定版本到 `.tools/` 并校验 sha256；nsh 的 Linux 二进制需要 glibc 2.35，系统更旧时它在 Docker 容器里跑（`debian:trixie-slim`，只借用它的 C 库）。其他平台按 nsh 自己的方式安装，或用 `NSH=<nsh 路径>` 指定。

## 从其他设备访问

主机在一台机器上跑，浏览器在另一台上开，有两条路。

**一、端口转发（推荐，主机不用改任何参数）。** 主机照常 `pnpm start`，只监听 `127.0.0.1`；在你自己的电脑上把 8788 端口转过来（`ssh -L`，或 IDE 的端口转发面板）：

```sh
ssh -L 8788:127.0.0.1:8788 <主机所在的机器>
```

然后在自己电脑的浏览器里打开 **http://localhost:8788**。页面和主机同源、地址是回环，所以不需要令牌。

**二、局域网直连。** 让主机监听所有网卡：

```sh
pnpm start --host 0.0.0.0
```

监听的不再是回环地址，门禁自动打开。启动时主机会为这台机器的每个网络地址各打印一个带令牌的链接（括号里是网卡名）；在浏览器里打开其中一个**一次**，之后这台浏览器靠 Cookie 进入，不再需要令牌；不带令牌的访问一律是 401。前提是两台机器网络相通、防火墙放行 8788。经过会改写地址或卸载 TLS 的代理时，页面的来源和主机看到的不一致，要用 `--allow-origin <页面地址>` 放行。

## 开发

```sh
pnpm dev --allow-origin http://127.0.0.1:3000   # 主机，改动即重启
pnpm dev:client                                 # 客户端 dev server → http://127.0.0.1:3000
```

然后打开 `http://127.0.0.1:3000/?host=http://127.0.0.1:8788`（dev 页面和主机不同源，所以主机要用 `--allow-origin` 放行这个来源）。

用 `http://<地址>` 直接打开的页面不是浏览器的「安全上下文」，有些浏览器 API 不给（`crypto.randomUUID`、剪贴板 API 等）。发消息要用到前者，客户端启动时会补上一个（`apps/client/src/services/random-uuid.ts`）；给客户端写新代码时不要直接依赖这类 API。

**界面字体。** 客户端不带字体文件，界面用系统字体：等宽的拉丁字体在前，中文交给系统自己的字体（macOS 的 PingFang、Windows 的微软雅黑、Linux 的 Noto Sans CJK 等）。字体栈只有一处：`apps/client/src/components/theme.ts` 里的 `systemFont`。要自带一套，把**许可允许再分发**的 woff2 和它的许可文本放进 `apps/client/assets/`，在 `theme.ts` 里 `import`（nsh 按文件里的家族名登记它），再把它排到 `systemFont` 最前面。eta 内置字体的中文部分是阿里巴巴普惠体，不在 OFL 之下，所以没有搬过来。

## 多端：一套代码

`apps/client` 只有一份 TSX。目标由 nsh 的 `--target` 决定：

| 目标                                           | 命令                                                    | 状态                                          |
| ---------------------------------------------- | ------------------------------------------------------- | --------------------------------------------- |
| 网页                                           | `pnpm build:web`                                        | 已验证，主机直接在 `/` 上提供                 |
| iOS / Android / macOS / Windows / Linux / 鸿蒙 | `pnpm --filter @setsuna/client package --target <目标>` | **未验证**：需要 Xcode / Android SDK 等工具链 |

原生打包前还要补的事：eta 原脚本里给原生包做的暂存（各平台图标、签名、发布）没有移植，原稿在 `scripts/vendor/nsh-client.ts`；原生端的首次运行与更新流程仍指向 eta 的主机程序和发布渠道。在那之前，手机上用浏览器打开主机的网页地址即可（响应式布局）。

## 测试与检查

```sh
pnpm check          # 类型检查：主机 tsc + 客户端 nsh check
pnpm test           # vitest：主机与三个包（34 个文件，370 个用例）
pnpm test:client    # 客户端：nsh test（874 个用例，约 20 秒）
pnpm format         # dprint
```

主机测试不起真实进程：运行时用 oar 的脚本化实现（或测试里的一个按脚本说话的假会话），管道测试开真实的 WebSocket。客户端测试原样来自 eta。机器负载很高时客户端偶有用例超时，加 `-j 2` 重跑：`node scripts/nsh.mjs test -j 2`。

## 安全须知

- **智能体以运行主机的那个用户的身份执行命令**，工作目录是会话选的目录。oar 默认让运行时跳过权限确认（Claude Code 用 `--dangerously-skip-permissions`，Codex 是 `danger-full-access` 加 `approvalPolicy: never`），**没有人工审批环节**。只在你信得过的机器和账号上跑。
- 默认只监听 `127.0.0.1`。监听到别的地址（或给了 `--token-file`）时，除了 `/up` 之外的请求都要令牌：脚本用 `Authorization: Bearer`，浏览器打开一次 `/?token=…` 换成一个 HttpOnly、SameSite=Strict 的 Cookie（里面是令牌的哈希）。令牌在 `<数据目录>/access-token`（权限 0600），不要提交或外传。
- 浏览器页面来源不在白名单里的 WebSocket 握手会被拒绝，防止别的网页借浏览器驱动主机。
- 数据目录里是全部对话记录（明文 SQLite）。
- 主机自己不发 `Content-Security-Policy`。放到不可信网络之前，在反向代理层加 TLS 和 CSP；nsh 构建时给出的最小策略是 `script-src 'self' 'wasm-unsafe-eval'; img-src 'self' blob: data:`。

## 已知限制与路线

- **看板与任务管理**（multica / eta 的 Tasks、Captain、Routines）：没有做。客户端里这些入口会随主机能力出现，但页面要主机把对应的状态和操作都实现了才可用——这是下一期的主体。
- **附件**：主机没有 `conversations.attach`，客户端的附件按钮是隐藏的。
- **远程机器**：Machines 只有本机；SSH 安装、手机配对码没有做。
- **其他运行方式**：Claude Code 完整验证过。Codex 主机侧链路是通的（能拉起、送提示、把失败和停止写回），但它在一台开发机上拿不到模型回复（429，直接跑 `codex exec` 也一直重连），这是 Codex 到所配置模型服务之间的事。Pi、Antigravity 等没实测。
- **上下文读数**：Claude Code 在带工具调用的回合里没有可用读数，成员行显示 N/A（与 eta 的行为一致）；单次调用的回合有读数。
- **原生端**：没有打包验证，见上面「多端」。
- **仍是 eta 的东西**：`eta://` 链接 scheme、客户端 `eta.*` 存储键、`X-Eta-Token` 请求头、`icon.iconset/` 与 `dmg*` 里的图标和名字、原生端的首次运行/更新流程。它们是线上格式或已存下的键，改名是一次迁移。
- **只有单主机、单用户**，没有部署方案（systemd、镜像）。
- **界面字体随系统而变。** 客户端不带字体文件，中文显示成各系统自己的字体。首次加载约 3 MB（打包后的目录 15.7 MB，其中大头是 nsh 运行时；浏览器只取压缩过的一份）；内容带哈希的文件缓存一年。
- 主机写给人看的句子（失败原因、重启提示）只有英文，客户端界面设成中文时它们也是英文。

## 许可

Apache-2.0，见 [LICENSE](LICENSE)。依赖与来源：oar（Apache-2.0）、nsh（Apache-2.0）、eta（MIT，见 [VENDORED.md](VENDORED.md)）。
