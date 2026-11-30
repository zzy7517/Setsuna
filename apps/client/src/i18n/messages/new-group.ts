/** The new group dialog (a group works in one project or several): its two steps and what each says. */
export const newGroupMessages = {
  ngTitle: ["New group", "新建群组"],
  ngProjectStep: ["Projects", "项目"],
  ngPickProject: [
    "Pick the projects this group works in. Agents' sessions start in the first one.",
    "选这个群组干活的项目，可以多选。智能体的会话从第一个里起步。",
  ],
  ngPicked: ["Ticked: {{projects}}", "已选：{{projects}}"],
  ngFirstIsHome: [
    "{{project}} is the first: the members' sessions start there.",
    "{{project}} 是第一个：成员的会话从那里起步。",
  ],
  ngNothingPicked: [
    "Tick a project to go on. Tick more than one, and the order is where each one stands.",
    "勾选一个项目才能继续。勾多个时，先后就是它们的顺序。",
  ],
  ngTicked: ["{{count}} ticked", "已选 {{count}} 个"],
  ngFilter: ["Filter projects", "筛选项目"],
  ngFilterPlaceholder: ["Type to filter…", "输入以筛选…"],
  ngNoProjects: [
    "No projects yet. Add one, and the group is made in it.",
    "还没有项目。先添加一个，群组建在它里面。",
  ],
  ngNoMatch: [
    "No projects match '{{query}}'.",
    "没有匹配「{{query}}」的项目。",
  ],
  ngAddProject: ["Add project…", "添加项目…"],
  ngOnMachine: ["on {{name}}", "在 {{name}} 上"],
  ngNoAgents: [
    "No agents on {{name}} yet. Make one on that machine first.",
    "{{name}} 上还没有智能体。先在那台机器上建一个。",
  ],
  ngWho: ["Who works in this group?", "谁在这个群里工作？"],
  ngName: ["Group name", "群组名称"],
  ngNamePlaceholder: ["Optional", "选填"],
  ngLastStep: ["Last step", "最后一步"],
  ngNextMembers: ["Next: Members", "下一步：成员"],
  ngHint: [
    "↑↓ to move · Enter to tick · Esc to go back",
    "↑↓ 移动 · Enter 勾选 · Esc 返回",
  ],
};
