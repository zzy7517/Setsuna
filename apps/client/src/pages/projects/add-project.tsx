import type {
  MachineView,
  ProjectResults,
  RecentPlace,
} from "@eta/client-contracts";
import type { IconName } from "../../components/icons";
import type { Layout } from "../../components";
import { back, chooseMethod, currentPage } from "@eta/client-contracts";
import { effect, signal, View } from "nsh";
import {
  Button,
  colors,
  dialogWidth,
  Field,
  focusRing,
  grow,
  Icon,
  Label,
  Modal,
  row,
  SmoothScroll,
  textFaces,
  textStyle,
} from "../../components";
import { Callout } from "../../ui";
import { showToast } from "../../components/toast";
import { control, icon, space } from "../../components/tokens";
import { uiText } from "../../i18n";
import { useHost } from "../../services/host";
import { DirectoryOptions } from "../new-conversation/directory-options";
import { failureText } from "../new-conversation/place-errors";
import { usePlaceFlow } from "../new-conversation/use-place-flow";
import { projectFailure, type ProjectFailure } from "./project-failure";

/** The ways of adding a project, as orca's menu has them: a folder that is there, one cloned, one made. */
type Way = "browse" | "clone" | "create";

/** The dialog's height off phones; on a phone the sheet takes part of the screen for each step. */
const dialogHeight = 480;
const phoneSheetHeight = { ways: "42%", place: "66%", create: "72%" } as const;
/** The footer bar with the step's buttons. */
const footerHeight = { phone: 56, desktop: 52 } as const;
/** A way's row on a phone, and off one. */
const wayHeight = { phone: 56, desktop: 48 } as const;
/** A refusal said under the picker. */
const note = { paddingHorizontal: space[16], paddingVertical: space[8] };

/**
 * Add a project, three ways (orca's Add project menu): browse for a folder that is there, clone
 * one from a URL, or make a new one. The first two are the directory picker a new conversation
 * uses (`usePlaceFlow`, `DirectoryOptions`): the folder chosen, or the one a clone left, is added
 * as it is. The third is a folder's name under a parent of the machine's, made a repository by
 * the host (`projects.createFresh`). What is added already is said, not refused.
 */
export function AddProject(props: {
  layout: Layout;
  onClose: () => void;
  onAdded: (id: string) => void;
}) {
  const host = useHost();
  const c = colors();
  const type = textFaces();
  const phone = () => props.layout === "phone";
  /** The way the picker serves: a project of its own (a folder that is there, or a clone's), or the folder a new project goes into. */
  const way = signal<Way>("browse");
  // An SSH host is offered for a folder that is there only: nothing is cloned or made on one.
  const picker = usePlaceFlow({ ssh: () => way() === "browse" });
  const step = signal<"ways" | "place" | "create">("ways");
  const parent = signal("");
  const name = signal("");
  const busy = signal(false);
  const failure = signal<ProjectFailure | undefined>(undefined);

  const ways = () =>
    [
      {
        id: "browse" as Way,
        label: uiText("addProjectBrowse"),
        detail: uiText("addProjectBrowseDetail"),
        icon: "folder" as IconName,
        closed:
          !host.can("places.list") && !host.can("places.search")
            ? uiText("placesUnavailable")
            : undefined,
      },
      {
        id: "clone" as Way,
        label: uiText("addProjectClone"),
        detail: uiText("addProjectCloneDetail"),
        icon: "download" as IconName,
        closed: host.can("places.clone")
          ? undefined
          : uiText("placesUnavailable"),
      },
      {
        id: "create" as Way,
        label: uiText("addProjectCreate"),
        detail: uiText("addProjectCreateDetail"),
        icon: "plus" as IconName,
        closed: undefined,
      },
    ] as const;

  /** Where a new project goes by default: the folder of the place used last, else the machine's home. */
  const defaultParent = () =>
    host.list<RecentPlace>("places", "recent")[0]?.parent?.path ??
    host.list<MachineView>("machines")[0]?.home ??
    "";
  function enterPlace(which: Way) {
    way.set(which);
    failure.set(undefined);
    picker.directory.set(undefined);
    picker.error.set(undefined);
    step.set("place");
  }
  function enterCreate() {
    if (parent() === "") parent.set(defaultParent());
    name.set("");
    failure.set(undefined);
    step.set("create");
  }
  function previous() {
    if (picker.clone()) {
      void picker.cancelClone();
      return;
    }
    if (picker.busy() || busy()) return;
    failure.set(undefined);
    picker.error.set(undefined);
    if (step() === "create") {
      step.set("ways");
      return;
    }
    if (step() === "ways") {
      props.onClose();
      return;
    }
    // Back from the clone's page skips the picker's own list of ways: it came from this dialog's.
    const earlier = back(picker.flow());
    const skip =
      way() === "clone" &&
      earlier !== null &&
      earlier.pages.length === 1 &&
      currentPage(earlier).kind === "method";
    if (earlier === null || skip) {
      picker.directory.set(undefined);
      // To the step the way came from: the create way's picker is opened from its form.
      step.set(way() === "create" ? "create" : "ways");
    } else picker.flow.set(earlier);
  }

  // Cloning starts on the page a URL is pasted into, over the picker's list of ways.
  effect(() => {
    if (step() !== "place" || way() !== "clone") return;
    const state = picker.flow();
    const page = currentPage(state);
    if (state.pages.length === 1 && page.kind === "method")
      picker.flow.update((current) =>
        chooseMethod(current, page.machineId, "github"),
      );
  });

  /** The folder chosen, or the one a clone left: added, and its page opened. */
  async function add(path: string, machineId: string) {
    if (busy()) return;
    busy.set(true);
    failure.set(undefined);
    try {
      const result = await host.call<ProjectResults["add"]>("projects", "add", {
        machineId,
        path,
      });
      showToast({
        title: uiText(result.existed ? "projectAddedAlready" : "projectAdded", {
          name: result.project.name,
        }),
        tone: result.existed ? "blue" : "green",
      });
      if (host.can("places.remember"))
        void picker.place("remember", { machineId, path }).catch(() => {});
      props.onAdded(result.project.id);
    } catch (problem) {
      // Said under the picker: another folder can be chosen, or the way back taken.
      picker.directory.set(undefined);
      failure.set(projectFailure(problem));
    } finally {
      busy.set(false);
    }
  }

  effect(() => {
    const choice = picker.directory();
    if (step() !== "place" || choice === undefined) return;
    if (way() === "create") {
      parent.set(choice.path);
      picker.directory.set(undefined);
      step.set("create");
      return;
    }
    void add(choice.path, choice.machineId);
  });

  async function create() {
    if (busy() || name().trim() === "" || parent().trim() === "") return;
    busy.set(true);
    failure.set(undefined);
    try {
      const result = await host.call<ProjectResults["createFresh"]>(
        "projects",
        "createFresh",
        { parent: parent().trim(), name: name().trim() },
      );
      showToast({
        title: uiText(result.existed ? "projectAddedAlready" : "projectAdded", {
          name: result.project.name,
        }),
        tone: result.existed ? "blue" : "green",
      });
      props.onAdded(result.project.id);
    } catch (problem) {
      failure.set(projectFailure(problem));
    } finally {
      busy.set(false);
    }
  }

  const title = () =>
    step() === "ways"
      ? uiText("addProject")
      : step() === "create"
        ? uiText("addProjectCreate")
        : way() === "clone"
          ? uiText("addProjectClone")
          : way() === "create"
            ? uiText("addProjectParentTitle")
            : uiText("addProjectBrowse");
  const field = {
    height: phone() ? control.touch : control.lg,
    paddingHorizontal: space[12],
    ...textStyle(type("small")),
    borderColor: c().strong,
  };
  return (
    <Modal
      title={title()}
      phone={phone()}
      sheet={phone()}
      overPhoneNavigation={phone()}
      modalFocus
      stepHeader
      blurBackdrop={props.layout === "desktop"}
      onClose={previous}
      width={dialogWidth.lg}
      height={phone() ? phoneSheetHeight[step()] : dialogHeight}
    >
      <SmoothScroll style={grow} scrollbar={false}>
        <If when={step() === "ways"}>
          <Label
            variant="small"
            tone="muted"
            style={{
              paddingHorizontal: space[16],
              paddingTop: space[12],
              paddingBottom: space[8],
            }}
          >
            {uiText("addProjectHow")}
          </Label>
          <Each of={ways()} key={(entry) => entry.id}>
            {(entry) => (
              <View
                role="button"
                accessibilityLabel={entry().label}
                accessibilityState={{ disabled: entry().closed !== undefined }}
                onPress={() =>
                  entry().closed === undefined &&
                  (entry().id === "create"
                    ? enterCreate()
                    : enterPlace(entry().id))
                }
                hoverStyle={{ backgroundColor: c().selected }}
                focusVisibleStyle={focusRing(c(), "inset")}
                style={{
                  ...row,
                  alignItems: "center",
                  minHeight: phone() ? wayHeight.phone : wayHeight.desktop,
                  paddingHorizontal: space[16],
                  gap: space[12],
                  borderBottomWidth: phone() ? 1 : 0,
                  borderColor: c().border,
                  cursor: entry().closed === undefined ? "pointer" : "default",
                }}
              >
                <Icon name={entry().icon} size={icon.md} tone="muted" />
                <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                  <Label
                    lines={1}
                    tone={entry().closed === undefined ? "ink" : "muted"}
                  >
                    {entry().label}
                  </Label>
                  <Label variant="small" tone="muted" lines={1}>
                    {entry().closed ?? entry().detail}
                  </Label>
                </View>
                <If when={phone()}>
                  <Icon name="right" size={icon.md} tone="muted" />
                </If>
              </View>
            )}
          </Each>
        </If>
        <If when={step() === "place"}>
          <DirectoryOptions
            picker={picker}
            title={title()}
            layout={props.layout}
          />
          {/* What the picker itself could not do (a clone that failed, a path refused), as the
              new conversation's picker says it; then what adding the folder could not. */}
          <If when={picker.error()}>
            {(error) => (
              <View style={note}>
                <Callout
                  tone="danger"
                  inline
                  title={failureText(error())}
                  description={
                    error().detail && error().code !== "other"
                      ? error().detail
                      : undefined
                  }
                />
              </View>
            )}
          </If>
          <If when={failure()}>
            {(why) => (
              <View style={note}>
                <Callout
                  tone="danger"
                  inline
                  title={why().text}
                  description={why().detail}
                />
              </View>
            )}
          </If>
        </If>
        <If when={step() === "create"}>
          <View
            style={{
              paddingHorizontal: phone() ? space[16] : space[20],
              paddingTop: space[16],
              gap: space[16],
            }}
          >
            <View style={{ gap: space[4] }}>
              <Label variant="caption">{uiText("addProjectParent")}</Label>
              <View style={{ ...row, gap: space[8], alignItems: "center" }}>
                <Field
                  label={uiText("addProjectParent")}
                  placeholder="~"
                  value={parent()}
                  onChange={parent.set}
                  style={{ ...field, flex: 1, minWidth: 0 }}
                />
                <Button
                  label={uiText("addProjectChooseParent")}
                  size={phone() ? control.touch : control.md}
                  onPress={() => enterPlace("create")}
                />
              </View>
            </View>
            <View style={{ gap: space[4] }}>
              <Label variant="caption">{uiText("addProjectNameLabel")}</Label>
              <Field
                label={uiText("addProjectNameLabel")}
                placeholder={uiText("addProjectNamePlaceholder")}
                value={name()}
                autoFocus
                onChange={name.set}
                onSubmit={() => void create()}
                style={field}
              />
            </View>
            <Label variant="small" tone="muted">
              {uiText("addProjectCreateDetail")}
            </Label>
            <If when={failure()}>
              {(why) => (
                <Callout
                  tone="danger"
                  inline
                  title={why().text}
                  description={why().detail}
                />
              )}
            </If>
          </View>
        </If>
      </SmoothScroll>
      <View
        style={{
          ...row,
          height: phone() ? footerHeight.phone : footerHeight.desktop,
          justifyContent: "flex-end",
          alignItems: "center",
          gap: space[8],
          paddingHorizontal: phone() ? space[16] : space[20],
          borderTopWidth: 1,
          borderColor: c().border,
        }}
      >
        <Button
          label={step() === "ways" ? uiText("cancel") : uiText("back")}
          tone="ghost"
          size={phone() ? control.touch : control.sm}
          disabled={picker.busy() || busy()}
          onPress={previous}
        />
        <If when={step() === "create"}>
          <Button
            label={uiText("addProjectCreateButton")}
            tone="primary"
            size={phone() ? control.touch : control.sm}
            busy={busy()}
            disabled={!name().trim() || !parent().trim()}
            onPress={() => void create()}
          />
        </If>
      </View>
    </Modal>
  );
}
