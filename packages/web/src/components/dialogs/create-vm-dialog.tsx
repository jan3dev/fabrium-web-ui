import { type FormEvent, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { FabriumApiError } from "../../client/fabrium-api";
import { serverText } from "../../lib/fabrium-errors";
import type { Agent, CreateVmRequest, Project, VmInstanceType } from "../../model/types";
import { Failure, Field } from "./agent-dialog";
import { AutoStopField, DEFAULT_AUTO_STOP_HOURS, parseAutoStopHours } from "./auto-stop-field";
import { ProjectSelector, ProjectVmNote, projectGone } from "./project-selector";

/** The VM name rule of the daemon and the control plane. */
const VM_NAME_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;

const typeLabel = (t: VmInstanceType) =>
  `${t.name} · ${t.vcpus} vCPU · ${+(t.memory_mib / 1024).toFixed(1)} GiB${t.sev_snp ? " · Confidential" : ""}`;

interface CreateVmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The agent the VM is for. It has no live VM. */
  agent: Agent;
  /** `null` while they load or when they failed. */
  types: VmInstanceType[] | null;
  typesError: string | null;
  /** `null` while the list loads or when it failed. */
  projects: Project[] | null;
  projectsError: string | null;
  /** `can.manage` of the project list: the selector offers Create project. */
  canManageProjects: boolean;
  /** Creates a project. Rejects with the reason it failed. */
  onCreateProject: (name: string) => Promise<Project>;
  /** Creates the VM. Rejects with the reason it failed. */
  onSubmit: (req: CreateVmRequest) => Promise<void>;
  /** The instance has a GitHub App: the dialog offers it. */
  offerGithubApp?: boolean;
}

export function CreateVmDialog({ open, onOpenChange, agent, ...rest }: CreateVmDialogProps) {
  const [submitting, setSubmitting] = useState(false);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && submitting) return;
        onOpenChange(next);
      }}
    >
      {/* Mounted only while open: nothing typed here, secrets included, outlives the dialog. */}
      {open ? (
        <CreateVmForm
          key={agent.id}
          agent={agent}
          submitting={submitting}
          setSubmitting={setSubmitting}
          close={() => onOpenChange(false)}
          {...rest}
        />
      ) : null}
    </Dialog>
  );
}

function CreateVmForm({
  agent,
  types,
  typesError,
  projects,
  projectsError,
  canManageProjects,
  onCreateProject,
  onSubmit,
  offerGithubApp = false,
  submitting,
  setSubmitting,
  close,
}: Omit<CreateVmDialogProps, "open" | "onOpenChange"> & {
  submitting: boolean;
  setSubmitting: (submitting: boolean) => void;
  close: () => void;
}) {
  const [form, setForm] = useState({
    vmName: "",
    /** `null` means the default type. */
    instanceType: null as string | null,
    /** Typed text, so a half-typed value stays visible. */
    autoStopHours: String(DEFAULT_AUTO_STOP_HOURS),
    havenKey: "",
    githubToken: "",
  });
  const github = useGithubMode(offerGithubApp);
  const [failure, setFailure] = useState<{ message: string; step?: string } | null>(null);
  const set = (key: keyof typeof form, value: string) => setForm((f) => ({ ...f, [key]: value }));
  const [projectId, setProjectId] = useState(agent.project_id);
  const gone = projectGone(projects, projectId);

  // An agent with a VM name gets its VM back under that name.
  const fixed = agent.vm?.name;
  const vmName = fixed ?? form.vmName.trim();
  const nameError =
    !fixed && vmName !== "" && !VM_NAME_RE.test(vmName)
      ? "Use lowercase letters, digits, or hyphens, and start with a letter or a digit. At most 63 characters."
      : undefined;
  const instanceType = form.instanceType ?? types?.find((t) => t.default)?.name ?? "";
  const autoStopHours = parseAutoStopHours(form.autoStopHours);
  const havenKey = form.havenKey.trim();
  const githubToken = form.githubToken.trim();
  // The agent as the list shows it now: a refresh can take the right away, or give it a live VM.
  const canCreate =
    agent.can.create_vm &&
    types !== null &&
    VM_NAME_RE.test(vmName) &&
    autoStopHours !== null &&
    havenKey !== "" &&
    !gone &&
    !submitting;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!canCreate || autoStopHours === null) return;
    setSubmitting(true);
    setFailure(null);
    try {
      await onSubmit({
        agent: agent.id,
        name: vmName,
        ...(instanceType ? { instance_type: instanceType } : {}),
        auto_stop_hours: autoStopHours,
        haven_api_key: havenKey,
        ...githubCredentials(github.mode, githubToken),
        ...(projectId ? { project_id: projectId } : {}),
      });
      setSubmitting(false);
      close();
    } catch (err) {
      setFailure({
        message: serverText(err),
        step: err instanceof FabriumApiError ? err.step : undefined,
      });
      setSubmitting(false);
    }
  };

  const nameHint = fixed
    ? `This agent belongs to the VM ${fixed}. The other agents of that VM start with it.`
    : "Lowercase letters, digits, and hyphens.";

  return (
    <DialogContent
      className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg"
      aria-describedby={undefined}
    >
      <form onSubmit={submit} className="flex flex-col gap-5">
        <DialogHeader>
          <DialogTitle>Create a VM for {agent.name}</DialogTitle>
        </DialogHeader>
        <Field id="vm-name" label="VM name" hint={nameHint} error={nameError}>
          <Input
            id="vm-name"
            aria-describedby={nameError ? "vm-name-hint vm-name-error" : "vm-name-hint"}
            aria-invalid={!!nameError}
            value={fixed ?? form.vmName}
            onChange={(e) => set("vmName", e.target.value)}
            readOnly={!!fixed}
            disabled={submitting}
            autoFocus={!fixed}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="lima"
          />
        </Field>
        <ProjectSelector
          id="vm-project"
          projects={projects}
          loadError={projectsError}
          value={projectId}
          fallbackName={agent.project}
          onChange={setProjectId}
          canCreate={canManageProjects}
          onCreate={onCreateProject}
          // A project agent runs only on a project VM.
          noneDisabled={agent.project_id !== null}
          hint={
            agent.project_id !== null
              ? "This agent is in a project, so its VM must be in a project too."
              : undefined
          }
          disabled={submitting}
        />
        {projectId !== null ? <ProjectVmNote /> : null}
        {types ? (
          <Field id="vm-type" label="Instance type">
            <NativeSelect
              id="vm-type"
              value={instanceType}
              onChange={(e) => set("instanceType", e.target.value)}
              disabled={submitting}
            >
              {types.map((t) => (
                <option key={t.name} value={t.name}>
                  {typeLabel(t)}
                </option>
              ))}
            </NativeSelect>
          </Field>
        ) : typesError ? (
          <Alert tone="danger" className="p-3 text-caption1">
            <p>Could not load the instance types. {typesError}</p>
          </Alert>
        ) : (
          <p role="status" className="text-body2 text-text-secondary">
            Loading instance types…
          </p>
        )}
        <AutoStopField
          id="vm-auto-stop"
          value={form.autoStopHours}
          onChange={(v) => set("autoStopHours", v)}
          disabled={submitting}
        />
        <SecretFields
          havenKey={form.havenKey}
          githubToken={form.githubToken}
          onChange={set}
          githubChoice={github.choice}
          disabled={submitting}
        />
        {/* A gone project: the field says it. */}
        <Failure failure={gone ? null : failure} retry="Create VM" />
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={close} disabled={submitting}>
            Cancel
          </Button>
          <Button type="submit" disabled={!canCreate}>
            Create VM
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

/** How a VM reaches GitHub: a pasted token, the GitHub App of the instance, or not at all. */
type GithubMode = "token" | "app" | "none";

/** The GitHub access field of a form: the mode shown and how to change it. */
interface GithubChoice {
  mode: GithubMode;
  onChange: (mode: GithubMode) => void;
}

/**
 * The GitHub mode of a credentials form. Without an App, always the token field alone, where empty means no
 * GitHub access; `choice` is then undefined, so the form shows no mode field.
 */
export function useGithubMode(offerGithubApp: boolean): { mode: GithubMode; choice?: GithubChoice } {
  const [chosen, setChosen] = useState<GithubMode>("token");
  if (!offerGithubApp) return { mode: "token" };
  return { mode: chosen, choice: { mode: chosen, onChange: setChosen } };
}

/** The GitHub part of a credentials body. */
export function githubCredentials(
  mode: GithubMode,
  token: string,
): { github_token?: string; github_app?: true } {
  if (mode === "app") return { github_app: true };
  return mode === "token" && token ? { github_token: token } : {};
}

/** The credentials of a VM. The browser must not offer to save or fill them. */
export function SecretFields({
  havenKey,
  githubToken,
  onChange,
  githubChoice,
  disabled,
}: {
  havenKey: string;
  githubToken: string;
  onChange: (key: "havenKey" | "githubToken", value: string) => void;
  /** Absent: the instance has no GitHub App, and the form shows the token field alone. */
  githubChoice?: GithubChoice;
  disabled: boolean;
}) {
  const mode = githubChoice?.mode ?? "token";
  return (
    <>
      <Field id="haven-key" label="Haven API key">
        <Input
          id="haven-key"
          type="password"
          value={havenKey}
          onChange={(e) => onChange("havenKey", e.target.value)}
          disabled={disabled}
          autoComplete="off"
          spellCheck={false}
        />
      </Field>
      {githubChoice ? (
        <Field
          id="github-mode"
          label="GitHub access"
          hint={
            mode === "app"
              ? "The VM gets short-lived tokens of the instance's GitHub App, and commits as the App."
              : undefined
          }
        >
          <NativeSelect
            id="github-mode"
            value={mode}
            onChange={(e) => githubChoice.onChange(e.target.value as GithubMode)}
            disabled={disabled}
          >
            <option value="token">GitHub token</option>
            <option value="app">GitHub App of this instance</option>
            <option value="none">No GitHub access</option>
          </NativeSelect>
        </Field>
      ) : null}
      {mode === "token" ? (
        <Field id="github-token" label="GitHub token">
          <Input
            id="github-token"
            type="password"
            value={githubToken}
            onChange={(e) => onChange("githubToken", e.target.value)}
            disabled={disabled}
            autoComplete="off"
            spellCheck={false}
          />
        </Field>
      ) : null}
    </>
  );
}
