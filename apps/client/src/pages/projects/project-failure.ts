import { MAX_PROJECT_DESCRIPTION } from "@eta/client-contracts";
import { WireError } from "@eta/client-contracts/wire";
import { uiText } from "../../i18n";
import { problemText } from "../../services/problem-text";
import { failureText, placeFailure } from "../new-conversation/place-errors";

/** Why adding or changing a project was refused, in the user's words: the sentence, and what the machine said underneath it. */
export interface ProjectFailure {
  text: string;
  detail?: string;
}

/**
 * A refusal of `projects.add`, `projects.createFresh` or `projects.update`. The host's own
 * sentences are English; by the code it sends, each is said in the interface's language, and a
 * path's own refusals are the places' words. What has no code of its own is the host's sentence.
 */
export function projectFailure(problem: unknown): ProjectFailure {
  const refused = problem instanceof WireError ? problem.problem : undefined;
  const code = refused?.code;
  const params = refused?.params ?? {};
  const name = typeof params.name === "string" ? params.name : "";
  /** How long a description may be, as the host says; its known limit when it does not. */
  const max =
    typeof params.max === "number" ? params.max : MAX_PROJECT_DESCRIPTION;
  const detail = typeof params.detail === "string" ? params.detail : undefined;
  const withDetail = (text: string): ProjectFailure =>
    detail === undefined ? { text } : { text, detail };
  switch (code) {
    case "name_required":
      return { text: uiText("projectNameRequired") };
    case "name_invalid":
      return { text: uiText("projectNameInvalid") };
    case "target_not_empty":
      return { text: uiText("projectTargetNotEmpty", { name }) };
    case "git_identity_missing":
      return { text: uiText("projectGitIdentity") };
    case "git_init_failed":
      return withDetail(uiText("projectGitInitFailed"));
    case "initial_commit_failed":
      return withDetail(uiText("projectCommitFailed"));
    case "create_directory_failed":
      return withDetail(uiText("projectDirectoryFailed"));
    case "target_inaccessible":
      return withDetail(uiText("projectTargetUnreadable"));
    case "description_too_long":
      return { text: uiText("projectDescriptionTooLong", { max }) };
    case "no_git":
    case "not_found":
    case "not_directory":
    case "denied":
    case "invalid":
    case "not_absolute":
      return { text: failureText(placeFailure(problem)) };
    default:
      return { text: problemText(problem) };
  }
}
