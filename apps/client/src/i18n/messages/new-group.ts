/** The new group dialog (a group belongs to a project): its two steps and what each says. */
export const newGroupMessages = {
  ngTitle: ["New group", "新建群组"],
  ngProjectStep: ["Project", "项目"],
  ngPickProject: [
    "A group belongs to one project: pick the one its agents work in.",
    "群组属于一个项目：选一个，智能体在它的目录里干活。",
  ],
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
    "↑↓ to move · Enter to choose · Esc to go back",
    "↑↓ 移动 · Enter 选择 · Esc 返回",
  ],
};
