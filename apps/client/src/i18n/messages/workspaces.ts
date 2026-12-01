/*
 * The worktrees' cleanup, as Settings says it: the rules the user switches on, why each worktree
 * is kept, what the last looks did, and taking one away by hand.
 */
export const workspacesMessages = {
  workspacesRules: ["When a worktree goes", "工作区什么时候删"],
  workspacesList: ["Worktrees", "工作区列表"],
  workspacesReport: ["Tidying", "清理记录"],
  workspacesRuleFinished: [
    "A finished task's worktree goes",
    "任务结束就删掉它的工作区",
  ],
  workspacesRuleFinishedHint: [
    "Done, cancelled or archived, when nothing in it is uncommitted.",
    "任务已完成、已取消或已归档，且里面没有未提交的改动。",
  ],
  workspacesRuleMerged: ["Its work has landed", "分支已经合并"],
  workspacesRuleMergedHint: [
    "Every commit of its branch is in the project, and the task has been quiet for this long. The task itself is left as it is.",
    "分支的所有提交都已在项目里，且任务安静了这么久。任务本身不动。",
  ],
  workspacesRuleIdle: ["The task has been quiet", "任务长期没有动静"],
  workspacesRuleIdleHint: [
    "Its worktree goes when nothing in it is uncommitted, and the next run makes it again from its branch.",
    "里面没有未提交改动时才删，下次运行会按分支重新建出来。",
  ],
  workspacesRuleOff: ["Never", "从不"],
  workspacesDays: ["{{days}} days", "{{days}} 天"],
  workspacesKeepIgnored: ["Ignored files keep it", "有被忽略的文件就保留"],
  // design-value: one character over the ceiling; shorten it when this page's copy is next touched
  workspacesKeepIgnoredHint: [
    "A .env or a local config the project's own directory has no copy of: lost, it is lost for good. This holds for a removal by hand too, until you say to take them.",
    "项目目录里没有副本的 .env 或本地配置：删掉就找不回来了。手动删除时也照样保留，除非你说一起删。",
  ],
  workspacesDeleteMergedBranch: [
    "Take a landed branch with its worktree",
    "分支已合并时连同分支一起删",
  ],
  workspacesDeleteMergedBranchHint: [
    "Only git's safe delete: a branch that has not landed, or that another worktree is on, stays.",
    "只用 git 的安全删除：没合并的分支、或另一个工作区用的分支，会保留。",
  ],
  workspacesScan: ["Look at what they hold", "读一下里面的情况"],
  workspacesScanning: ["Reading…", "正在读取…"],
  workspacesLookNow: ["Tidy now", "立刻清理"],
  workspacesLooking: ["Tidying…", "正在清理…"],
  workspacesNextLook: ["The next look is at {{time}}.", "下次清理：{{time}}。"],
  workspacesNoNextLook: [
    "No rule is on, so nothing is tidied on its own.",
    "没有开启规则，不会自动清理。",
  ],
  workspacesEmpty: ["No worktrees yet", "还没有工作区"],
  workspacesEmptyHint: [
    "A task's worktree is made by its first run, and listed here until it is taken away.",
    "工作区在任务第一次运行时创建，直到被删除前都会列在这里。",
  ],
  workspacesUnsupported: [
    "This host does not say what its worktrees hold",
    "这台主机不提供工作区的情况",
  ],
  workspacesNotScanned: ["Not read yet", "还没读过"],
  workspacesChanges: [
    "{{staged}} staged, {{unstaged}} unstaged, {{untracked}} untracked",
    "已暂存 {{staged}}，未暂存 {{unstaged}}，未跟踪 {{untracked}}",
  ],
  workspacesChangesUnknown: [
    "Git did not say what is uncommitted",
    "Git 没说清有没有未提交的改动",
  ],
  workspacesClean: ["Nothing uncommitted", "没有未提交的改动"],
  workspacesAtRisk: [
    "{{count}} ignored files the project has no copy of",
    "{{count}} 个被忽略的文件在项目里没有副本",
  ],
  workspacesAtRiskMaybe: [
    "Ignored files the project has no copy of, or more of them than were counted",
    "有被忽略的文件在项目里没有副本，或者比数到的多",
  ],
  workspacesAhead: [
    "{{ahead}} commits its base has not",
    "{{ahead}} 个提交还没合并",
  ],
  workspacesAheadNone: ["every commit landed", "提交全部已合并"],
  workspacesKeepMachineOffline: [
    "Its machine is not connected",
    "所在机器没连上",
  ],
  workspacesKeepMissing: ["The directory is gone", "目录已经不在了"],
  workspacesKeepRunGoing: ["A run is working in it", "有任务正在里面运行"],
  workspacesKeepUnreadable: ["Git would not say what is in it", "Git 读不出来"],
  workspacesKeepRulesOff: ["No rule is on", "没有开启规则"],
  workspacesKeepWaiting: [
    "Waiting: {{elapsed}} of {{after}} days",
    "等待中：{{elapsed}}/{{after}} 天",
  ],
  workspacesKeepNoRule: [
    "Not finished, and its work has not landed",
    "任务没结束，分支也还没合并",
  ],
  workspacesKeepUncommitted: ["Work not committed", "还有未提交的改动"],
  workspacesKeepIgnoredFiles: [
    "Ignored files the project has no copy of",
    "有被忽略的文件在项目里没有副本",
  ],
  workspacesKeepLeftover: ["No task claims it", "没有任务认领"],
  workspacesWouldGo: ["It goes: {{rule}}", "会被删除：{{rule}}"],
  workspacesLeftover: ["Left behind", "遗留目录"],
  workspacesRemove: ["Remove", "删除"],
  /** What a screen reader says of a row's Remove, since every row has one: which worktree. */
  workspacesRemoveOf: ["Remove {{name}}", "删除 {{name}}"],
  workspacesRemoveTitle: ["Remove this worktree?", "删除这个工作区？"],
  workspacesRemoveDescription: [
    "It is deleted from the disk and cannot be undone. Its branch stays, unless you say to take it too.",
    "工作区会从磁盘上删掉，不能撤销。分支默认保留，除非你也选择删掉它。",
  ],
  workspacesRemoveManyDescription: [
    "They are deleted from the disk and cannot be undone. Their branches stay, unless you say to take them too.",
    "这些工作区会从磁盘上删掉，不能撤销。分支默认保留，除非你也选择删掉它们。",
  ],
  workspacesDiscardChanges: [
    "Delete it with its uncommitted work",
    "连同未提交的改动一起删除",
  ],
  workspacesDiscardAll: [
    "Delete everything in it, unchecked",
    "不检查，里面的东西全部删除",
  ],
  workspacesDeadHint: [
    "Git cannot read this directory, so nothing in it can be checked: everything in it goes, including anything that looks like work.",
    "Git 读不出这个目录，里面的东西没法检查：会全部删掉，包括看着像工作成果的。",
  ],
  workspacesAtRiskHere: [
    "These ignored files have no copy in the project: {{files}}",
    "这些被忽略的文件在项目里没有副本：{{files}}",
  ],
  workspacesDiscardIgnored: ["Delete them too", "连这些文件一起删除"],
  workspacesDeleteBranch: [
    "Take its branch too, if it has landed",
    "分支已合并时一并删除",
  ],
  workspacesRemoveFailed: ["It could not be removed", "没能删掉"],
  workspacesLastLook: [
    "The last look: {{removed}} removed, {{kept}} kept",
    "上次清理：删除 {{removed}} 个，保留 {{kept}} 个",
  ],
  workspacesNoLookYet: ["Nothing has been looked at yet", "还没有清理过"],
};
