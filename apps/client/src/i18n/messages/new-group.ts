/**
 * The new chat dialog (a chat works in one project or several): its two steps and what each says.
 * One member is a bot, several are a group; the steward is one of them, or none.
 */
export const newGroupMessages = {
  ngTitle: ["New chat", "新建聊天"],
  ngProjectStep: ["Projects", "项目"],
  ngMemberStep: ["Members", "成员"],
  ngPickProject: [
    "Pick the projects this chat works in. The members' sessions start in the first one",
    "选这个聊天干活的项目，可以多选。成员的会话从第一个里起步",
  ],
  ngPicked: ["Ticked: {{projects}}", "已选：{{projects}}"],
  ngFirstIsHome: [
    "{{project}} is the first: the members' sessions start there.",
    "{{project}} 是第一个：成员的会话从那里起步。",
  ],
  ngNothingPicked: [
    "Tick a project to go on. Tick more than one, and the order is where each one stands",
    "勾选一个项目才能继续。勾多个时，先后就是它们的顺序",
  ],
  ngTicked: ["{{count}} ticked", "已选 {{count}} 个"],
  ngFilter: ["Filter projects", "筛选项目"],
  ngFilterPlaceholder: ["Type to filter…", "输入以筛选…"],
  ngNoProjects: [
    "No projects yet. Add one, and the chat is made in it",
    "还没有项目。先添加一个，聊天建在它里面",
  ],
  ngNoMatch: ["No projects match “{{query}}”", "没有匹配「{{query}}」的项目"],
  ngAddProject: ["Add project…", "添加项目…"],
  ngNoAgents: ["No agents on {{name}} yet", "{{name}} 上还没有智能体"],
  ngNewAgent: ["New agent…", "新建智能体…"],
  ngWho: ["Who takes part in this chat?", "谁在这个聊天里？"],
  ngName: ["Chat name", "聊天名称"],
  ngNamePlaceholder: ["Optional", "选填"],
  ngLastStep: ["Last step", "最后一步"],
  ngNextMembers: ["Next: pick members", "下一步：选成员"],
  ngHint: [
    "↑↓ to move · Enter to tick · Esc to go back",
    "↑↓ 移动 · Enter 勾选 · Esc 返回",
  ],
};
