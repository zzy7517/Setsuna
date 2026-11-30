# 待办

第三期（远端机器上跑智能体、群组绑定项目、照 orca 添加项目和 SSH 主机）收尾时剩下的，按优先级排。每条写问题、位置、改法、怎么验。位置里的行号是评审当时的大致位置。

「之前记下的两条」排在其余之后。

## 一、挡着手测的

### 1. 远端的 CLI 拿不到登录 shell 里的环境变量

远端程序抓到了登录 shell 的整份环境，但只把 PATH 和一份白名单（代理、GitHub/GitLab 的 token、XDG、locale、`CLAUDE_CONFIG_DIR`、`CODEX_HOME` 等）交给 CLI。`ANTHROPIC_AUTH_TOKEN`、`ANTHROPIC_BASE_URL`、`ANTHROPIC_*` 的模型变量、`OPENAI_*` 都不在名单上。靠 shell 配置里的变量登录或指向中转端点的机器上，远端的 Claude Code 会报没登录或连不上模型；本机同样的配置能用，因为本机的 CLI 继承主机的整个环境。

- 位置：`apps/remote/src/login-env.ts` 的 `LOGIN_ENV_ALLOWLIST` 和 `overlayOf`（白名单没有别处引用）；`apps/remote/src/daemon/services.ts` 开头的注释；`apps/remote/src/daemon/daemon.ts` 里只记名字的 `overlayNames`。
- 改法：把登录 shell 的整个环境交给 CLI。保持现在的三条：守护进程仍是 `env -i` 起的，SSH 会话自己的变量不进去，日志里只记变量名、不记值。`README.md` 里「探到的只给 CLI 用」和「环境是 `env -i` 之后的……」两处、`VENDORED.md` 里提到白名单的地方跟着改。
- 怎么验：`apps/remote/test/daemon.test.ts` 里「captures the login shell's environment once…」旁边加一条：登录 shell 里的任意变量到了 CLI 的环境里，SSH 会话的变量没到，日志里只有名字。

## 二、主机和远端程序

### 2. 主机不在时，远端的闲置会话没人回收（要定做法）

主机停止，或者连接放弃、点了「断开」之后，远端机器上闲置的会话（CLI 进程在等输入）不会被收走，守护进程陪着一直不退，直到下次主机启动接上、再过十分钟才收。实验机上留下过七个这样的进程，三个多小时。

- 位置：`apps/remote/src/daemon/daemon.ts`（只有「没有活会话」才算闲置）；`apps/host/src/sessions/index.ts` 的 `IDLE_MS`（主机停止时远端会话是放开，不是结束）。
- 可选的做法：(a) 守护进程自己在没有主机连接时过一段时间（比如十分钟）收掉没在跑的会话；(b) 主机断开或停止时就结束没在跑的会话；(c) 保持现状。(a) 不改变「断开不打断任何东西」，又不留进程，倾向 (a)。
- 怎么验：停掉主机，在实验机上看闲置会话的进程在时限内退出、守护进程跟着退出；正在跑的会话不受影响。

### 3. 一条超过 4 MiB 的记录会卡住那台机器的记录流

oar 不限制单条记录的大小。一条记录编码后超过 `MAX_FRAME`（智能体读了一张几 MB 的图，或某个工具返回了一大段输出），守护进程的 `pump` 在它那里抛异常，后面同一连接上的记录都发不出去：主机上这一轮永远「工作中」，没有超时也没有解释；之后在这台机器上开的新会话都被拒（时间线上是 “frame too large: … > 4194304”）；重连后还卡在同一条上。那个会话被当场结束后才恢复。

- 位置：`apps/remote/src/protocol.ts` 的 `MAX_FRAME`、`encodeFrame`；`apps/remote/src/daemon/daemon.ts` 的 `pump`（每一趟对同一条记录再抛一次，没有 try）。
- 改法：入环时把超大的记录换成一条占位记录，并告诉主机这一条丢了（或者结束这个会话）；`pump` 对一条记录的编码失败要跳过并记日志。
- 怎么验：`apps/remote/test/daemon.test.ts` 里用一轮写一条 6 MiB 文本记录的运行时：这一轮正常结束，主机收到占位记录，之后开的会话照常。

### 4. 登录 shell 每条命令都打印一行时，新构建的前两次连接报部署失败

机器的 `.bashrc`（或 `/etc/profile.d`、`.zshenv`，集群登录节点常见）对每条命令都 `echo` 一行时，主机把「横幅 + 哈希」整体当作送文件的答复，判成不一致。远端其实已经核对、放好了。结果是：第一次点连接 `program` 是 `failed`，第二次一样，第三次才 `running`。

- 位置：`apps/host/src/ssh/deploy.ts` 的 `#sendIfAbsent`（整段 `stdout.trim()` 和哈希精确比较）。同文件里 `#start`、`#up` 用 `includes`，`#askFacts` 有围栏，`#unpack` 取最后一行，都没事。
- 改法：`#sendIfAbsent` 也用围栏，或者只看 stdout 的最后一行。
- 怎么验：假 ssh 的用例里让脚本先打印一行横幅；实验机的 `.bashrc` 顶部加一行 `echo`，第一次连接就是 `running`。

### 5. 机器重启后 pid 被别的进程占着，连接直接报错

远端机器重启过，`~/.setsuna-remote/run/` 下的 pid 文件和 socket 文件都还在，那个 pid 现在是别的进程。点连接：状态 `error`，“Setsuna could not make the connection, through a fault of its own.”，再点一样，在这台机器上建智能体被拒（`machine_offline`）。哪句话都没说怎么修。pid 没被复用时能自愈。

- 位置：`apps/remote/src/daemon/daemon.ts`（pid 文件指着活着的进程就拒绝启动，只看 `kill -0`）；`apps/host/src/ssh/deploy.ts`（探测到 daemon 就去 join）；`apps/host/src/ssh/connection.ts`（中继的拒绝被当成内部错误，不重试）。
- 改法：守护进程核对这个 pid 的 `/proc/<pid>/cmdline`（或启动时间）确实是自己的构建再拒绝；主机这边中继回 `no-daemon`、`ECONNREFUSED` 时当作「没有守护进程，socket 是死的」，先拿掉再启动。
- 怎么验：守护进程的用例里把 pid 文件改成一个别的活进程的 pid；假 ssh 的用例里中继回 `no-daemon` 之后连接继续走到 `connected`。

### 6. 主机找 Node 时读不到 nvm、fnm 装的 Node

主机探测用的是非交互的登录 shell（`-l -c`）。Debian、Ubuntu 的 `.bashrc` 开头就对非交互 shell `return`，zsh 的 `-l` 不读 `.zshrc`，nvm 的初始化通常在文件末尾。Linux 上只是不必要地多带一份 Node；macOS 当远端时明明有 Node 24，却被拒。

- 位置：`apps/host/src/ssh/deploy.ts` 的 `LOGIN_PROBE`。守护进程自己的探测已经是 `-ilc`（`apps/remote/src/login-env.ts`）。
- 改法：`LOGIN_PROBE` 也用 `-ilc`，stderr 照旧丢掉，输出有围栏。
- 怎么验：实验机上加一个只把 Node 放在 `.bashrc` 末尾的用户，连接后不带 Node、直接用它的。

### 7. 从 ssh config 同步来又删掉的主机，下次同步又回来

- 位置：`apps/host/src/ssh/hosts.ts` 的 `configHosts`，只拿没移除的主机比对。
- 改法：记住从 config 同步来、又被移除的主机，同步时不再加回来；用户手动再添加的照常。不做「恢复已移除的主机」的界面。
- 怎么验：`apps/host/test/ssh.test.ts` 里同步、移除、再同步，主机不再出现。

### 8. 看板的卡片要能说清任务在等什么（主机那一头）

合约已经加了 `BoardTaskView.queueReason`（可选，`packages/client-contracts/src/tasks.ts`），界面已经按「可能没有」在读。主机还没给，所以卡片上现在只写「排队中」，不写「等待某台机器连上」。

- 改法：`SELECT_TASK` 多选一列，执行者最新那次运行的 `queue_reason`，在看板的任务视图里给出 `queueReason`；运行没排队或没有运行时是 `null`。
- 怎么验：`apps/host/test/` 里排队等离线机器的任务，在看板视图里是 `machine_offline`。

### 9. 待验证：真的 CLI 闲置之后再开口

「闲置十分钟（或主机重启）后在同一个群组里再发一句会失败」已经修了，但只在脚本化的假 CLI 上验过。修复时把假 CLI 改成先答 `initialize`、再说 `system/init`，这是照 oar 的 Claude 适配器推出来的，真的 Claude Code 是不是这个顺序，在这里没法验证。

- 怎么验：真机上，远端智能体所在的群组闲置十分钟（或者重启主机），再发一句。应该正常回复。如果回复是 “Claude Code did not take the prompt (busy): busy”，就是推断错了，要回头查 oar 的适配器和 CLI 之间的这一段。

## 三、界面

### 10. 主机详情里的会话分不清是哪个任务，「结束」一点就结束

任务会话的目录显示成「…/task-15」，聊天会话的显示成一串 id。机器上有两个智能体、三个任务在跑时，是五行「Claude Code 运行中 …/task-15…19」，各带一个「结束」。

- 位置：`apps/client/src/pages/settings/ssh/ssh-details-dialog.tsx`。
- 改法：合约里 `SshRemoteSession.hostId` 是主机这一侧的会话 id，等于任务运行的 `sessionId`，按它对上智能体和任务，写成「{{智能体}} · 任务 #{{N}} {{标题}}」；有任务在跑的会话，结束前问一句。
- 怎么验：`apps/client/test/ssh-hosts.test.tsx` 里夹具给两个任务会话和一个聊天会话，行上有名字；结束任务会话时出现确认，取消后会话还在。

### 11. 移除主机时没说后果

确认里只说项目和远端文件，没说那台机器上还在跑的会话会怎样，也没说项目绑定的群组和任务会怎样。orca 会说清楚（远端终端会结束、工作区留着）。

- 改法：先看主机实际怎么做，再照着写，别写错。位置：移除主机的确认对话框和它的词条（`apps/client/src/i18n/messages/ssh.ts`）。

### 12. 英文单复数

“1 hosts”、“Synced 1 hosts”、“1 hosts imported from ~/.ssh/config”、“Added 1 projects”、“1 agents”。

- 位置：`apps/client/src/i18n/messages/ssh.ts`、`add-project.ts`、`projects.ts`。词条里没有单复数的逻辑，`sshRemoveProject(s)` 是单独处理过的，照它做。

### 13. 没用的和过时的文案

- `sshHostsHint`、`noSshHostsHint` 还只说「浏览目录、添加为项目」，要提到智能体、群组和任务；`noSshHostsHint` 其实不显示。
- `projects.ts` 里留着十几个没人用的键（`addProjectBrowse` 到 `projectAdded`），`apBrowserHint`、`apScanningStop`、`ngOnMachine` 也没用。
- 添加主机表单顶部那句以 “Sign in with a key in your ssh agent” 开头，而表单也收 identity file 和密码。

### 14. 添加项目菜单里的中文说明被截断

「添加 SSH 主机 · 通过 SSH 使用一台…」在 264 宽的菜单里被截成一行。

- 位置：`apps/client/src/pages/hosts/host-list.tsx`（`lines={1}`）。改法：允许两行，或者缩短。

## 四、已知毛边（可改可不改）

- 连接放弃或点了「断开」以后，正在跑的运行在主机这边一直算「工作中」，直到重连或主机重启。任务页有断线的横幅。
- 主机停下时远端正在写的一条群聊回复：主机这边记作被中断，机器上接着说的那部分不进转录。
- 换构建时只要机器上有「开着但闲置」的会话就一直 `update-pending`，详情里却说有活在跑（`apps/host/src/ssh/deploy.ts` 判的是 `live`，不是「在跑」）。和第 2 条一起改。
- 一条控制的回复正好丢在断线的那一瞬：主机把这一轮记失败，机器上照跑。窗口只有几毫秒。
- 「从没连上过」是按主机有没有探到过那台机器判断的（`SshConnection.remote === null`）。远端程序跑不起来、只按老办法连着的机器，之后断线会被写成「第一次连接失败」。想准确要在合约里加一个字段。
- 重试的次数没有分母（写「第 n 次」）。分母是主机重连梯子的长度，合约里没有。
- `kill` 掉 `pnpm start` 那个进程停不到主机（pnpm 不转发信号）。Ctrl-C 和关终端都是发给整个前台进程组的，没问题。
- 远端机器只支持 glibc 的 Linux x64/arm64；macOS 当远端要机器自己有 Node 24；musl（Alpine）被拒。

## 五、之前记下的两条（排在以上之后）

### 15. 创建群聊时跳进新建智能体

新建群组现在是两步：先选项目，再勾选那台机器上的智能体。一台机器上还没有智能体时，成员页只提示先去建一个，「开始」不可用，对话框里没有创建入口。新建智能体只开在设置里，保存成功后调用方也拿不到刚建的那个。

改冷启动这一支：

- 所选项目的那台机器上还没有智能体时，直接打开现有的「新建智能体」。
- 机器预先定在该项目所在的机器上。
- 创建成功后回到群组对话框，并勾上这个智能体。
- 取消则留在群组对话框，已选项目不丢。
- 这台机器上已经有智能体时，仍走现在的成员选择。

### 16. 优化添加 SSH 主机的交互

设置里的添加对话框：手动填写名称、地址、用户、端口和密钥；也可以读 `~/.ssh/config`，选一个别名填进表单，或把还没添加的一次全部导入。添加本身不发起连接。

这一条还没定要动哪一段。先记下，等说清别扭的是步骤、导入和手填抢同一个对话框，还是加完不连接。

## 六、等定的

- 第 2 条：远端的闲置会话怎么收（a、b、c 里选哪个）。
- 第 16 条：添加 SSH 主机别扭在哪一段。
- 侧边栏的群组列表要不要显示每个群组属于哪个项目（现在不显示，要到项目页的「群组」页签里看）。

## 七、先不做的

- 设置里的「运行方式」页列 SSH 机器上的运行方式。现在那一页只列本机的，从那里看不到远端 Claude Code 的登录状态，只能在新建智能体选机器时看到清单。
- 「启动时自动重连」的开关。orca 有；这里留着的连接启动时一律拉回来，除了退出前手动断开没有别的办法。
- 触屏上禁用按钮的原因提示（桌面是悬停才出现）。
- 自己加的 ACP 智能体（`acp.<id>`）：契约（`packages/client-contracts/src/acp.ts`）和客户端那几页（设置 → 外部智能体、`acp.test` / `acp.refresh` / `acp.deletePreview`）都是从 eta 搬来的，宿主侧一直没有实现，所以界面现在是隐藏的。Mistral Vibe 已经把 ACP 的客户端写好了（`packages/runtimes/src/acp/client.ts`），要做的时候把它接上 `~/.eta/acp.json`（每个 agent 一条 `{id, label, command, args, env}`）和宿主那几个方法即可，`vibe` 那时只是内置的一条。eta 的 `packages/eta-runtime-acp` 不能直接搬：它建在 eta 自己的 `@eta/server` 抽象上，不是 oar 的运行时。
