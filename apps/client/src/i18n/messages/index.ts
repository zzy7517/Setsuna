import { addProjectMessages } from "./add-project";
import { newGroupMessages } from "./new-group";
import { chatMessages } from "./chat";
import { commonMessages } from "./common";
import { connectionMessages } from "./connection";
import { conversationsMessages } from "./conversations";
import { machinesMessages } from "./machines";
import { modelSourcesMessages } from "./model-sources";
import { onboardingMessages } from "./onboarding";
import { pluginsMessages } from "./plugins";
import { projectsMessages } from "./projects";
import { routinesMessages } from "./routines";
import { settingsMessages } from "./settings";
import { sshMessages } from "./ssh";
import { skillsMessages } from "./skills";
import { tasksMessages } from "./tasks";
import { updatesMessages } from "./updates";
import { workspacesMessages } from "./workspaces";
import { pullRequestsMessages } from "./pull-requests";
import { channelsMessages } from "./channels";
import { usageMessages } from "./usage";
import { inboxMessages } from "./inbox";
import { islandMessages } from "./island";

export const clientMessages = {
  ...addProjectMessages,
  ...newGroupMessages,
  ...chatMessages,
  ...commonMessages,
  ...connectionMessages,
  ...conversationsMessages,
  ...machinesMessages,
  ...modelSourcesMessages,
  ...onboardingMessages,
  ...pluginsMessages,
  ...projectsMessages,
  ...routinesMessages,
  ...settingsMessages,
  ...sshMessages,
  ...skillsMessages,
  ...tasksMessages,
  ...updatesMessages,
  ...workspacesMessages,
  ...pullRequestsMessages,
  ...channelsMessages,
  ...usageMessages,
  ...inboxMessages,
  ...islandMessages,
};
