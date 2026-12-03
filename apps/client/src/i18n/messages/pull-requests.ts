/*
 * Open pull requests, as Settings lists them: title, repo, body preview, and a link out.
 */
export const pullRequestsMessages = {
  openPullRequests: ["Open pull requests", "开启的 PR"],
  openPullRequestsHint: [
    "Found in task worktrees; stays listed until merged or closed",
    "从任务工作区发现；合入或关闭后会从列表去掉",
  ],
  openPullRequestsEmpty: ["No open pull requests", "还没有开启的 PR"],
  openPullRequestsEmptyHint: [
    "A scan looks at each task's worktree for open PRs on its branch",
    "扫描会查看每个任务工作区分支上开启的 PR",
  ],
  openPullRequestsScan: ["Scan now", "立即扫描"],
  openPullRequestsScanning: ["Scanning…", "正在扫描…"],
  openPullRequestsUnsupported: [
    "This host does not track open pull requests",
    "这台主机不跟踪开启的 PR",
  ],
  openPullRequestsLastScan: [
    "Last scan {{time}}",
    "上次扫描 {{time}}",
  ],
  openPullRequestsOpen: ["Open on GitHub", "在 GitHub 打开"],
};
