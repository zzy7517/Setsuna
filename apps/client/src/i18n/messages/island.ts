export const islandMessages = {
  // The line at the top of the window (docs/DESIGN.md §17): what waits for the person and what is
  // running. Counted, never a name, so it stays one width as things come and go.
  islandNeedsYou: ["{{count}} waiting on you", "{{count}} 等你"],
  islandReview: ["{{count}} to review", "{{count}} 待验收"],
  islandRunning: ["{{count}} running", "{{count}} 在跑"],
  // Said for a few seconds after a run stops (`islandDoneDwell`), then it is gone.
  islandDone: ["{{count}} just finished", "{{count}} 刚完成"],
  islandWaitingOnYou: ["Waiting on you", "等你"],
  islandForReview: ["For you to review", "等你验收"],
  islandRunningNow: ["Running now", "正在跑"],
  islandJustFinished: ["Just finished", "刚完成"],
  // The card's two ways out, named as the pages are.
  islandOpenInbox: ["Inbox", "收件箱"],
  islandOpenTasks: ["Tasks", "任务"],
  // The rows a group has past the few it lists.
  islandMoreRows: ["{{count}} more", "还有 {{count}} 条"],
  // What the line says to a screen reader, from its own words.
  islandSummary: ["The line at the top: {{what}}", "顶上那行：{{what}}"],
};
