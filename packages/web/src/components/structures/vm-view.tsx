import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { ShieldCheckIcon } from "@/components/icons";
import { Alert } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatAbsoluteTime } from "@/lib/time";
import { cn } from "@/lib/utils";
import type { Vm, VmState } from "../../model/types";
import { initialAutoStopHours, parseAutoStopHours } from "../dialogs/auto-stop-field";
import { StartVmDialog } from "../dialogs/start-vm-dialog";
import { type VmAction, VmActionsMenu } from "./vm-actions-menu";

export type { VmAction } from "./vm-actions-menu";

export const STATE_TONE: Record<VmState, "success" | "neutral" | "warning"> = {
  running: "success",
  stopped: "neutral",
  pending: "warning",
  stopping: "warning",
  "shutting-down": "warning",
};

const HEADERS = ["Name", "Agents", "Owner", "Project", "Type", "State", "IP", "Launched"];

function launchedLabel(iso: string): string {
  const ts = Date.parse(iso);
  return Number.isNaN(ts) ? iso : formatAbsoluteTime(ts);
}

interface VmViewProps {
  /** `null` until the first answer. */
  vms: Vm[] | null;
  /** The last error from loading the list. */
  error: string | null;
  /** The user is not an admin or an owner, or VM management is off. */
  noAccess: boolean;
  /** VMs with an action in flight. */
  busyIds: ReadonlySet<string>;
  /** Start comes with the auto-stop hours chosen in its dialog. Update credentials opens its dialog. */
  onAction: (vm: Vm, action: VmAction, autoStopHours?: number) => void;
  /** Sets the hours of uptime after which the VM stops itself. */
  onSetAutoStop: (vm: Vm, hours: number) => void;
  /** Turns the auto-start on mention of a VM on or off. */
  onSetAutoStart: (vm: Vm, on: boolean) => void;
  onRetry: () => void;
}

export function VmView({
  vms,
  error,
  noAccess,
  busyIds,
  onAction,
  onSetAutoStop,
  onSetAutoStart,
  onRetry,
}: VmViewProps) {
  // The VM whose delete confirmation is open, by id.
  const [deleting, setDeleting] = useState<string | null>(null);
  const doomed = vms?.find((vm) => vm.id === deleting);
  // The menu trigger that opened the delete confirmation: the focus returns to it.
  const deleteTrigger = useRef<HTMLElement | null>(null);
  const [starting, setStarting] = useState<string | null>(null);
  const startable = vms?.find((vm) => vm.id === starting) ?? null;

  // Forget a VM that left the list, so its return cannot bring back the confirmation.
  useEffect(() => {
    if (deleting && !doomed) setDeleting(null);
  }, [deleting, doomed]);
  useEffect(() => {
    if (starting && !startable) setStarting(null);
  }, [starting, startable]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex items-center justify-between gap-4 border-b border-border px-6 py-4">
        <h1 className="font-heading text-subtitle font-medium">VMs</h1>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-6">
        {noAccess ? (
          <Notice title="No access">
            Only workspace VM creators, admins, and owners can manage VMs. If you
            are one, VM management may be off for this workspace.
          </Notice>
        ) : vms === null ? (
          <FirstLoad what="VMs" error={error} onRetry={onRetry} />
        ) : vms.length === 0 ? (
          <Notice title="No VMs yet">
            Create one from an agent on the Agents page.
          </Notice>
        ) : (
          <>
            {error ? (
              <Alert tone="danger" className="mb-4">
                <p>Could not refresh the list. {error}</p>
              </Alert>
            ) : null}
            <VmTable
              vms={vms}
              busyIds={busyIds}
              onAction={onAction}
              onSetAutoStop={onSetAutoStop}
              onSetAutoStart={onSetAutoStart}
              onConfirmDelete={(id, trigger) => {
                deleteTrigger.current = trigger;
                setDeleting(id);
              }}
              onConfirmStart={setStarting}
            />
          </>
        )}
      </div>
      <StartVmDialog
        vm={startable}
        onCancel={() => setStarting(null)}
        onConfirm={(vm, hours) => {
          setStarting(null);
          onAction(vm, "start", hours);
        }}
      />
      <AlertDialog
        open={!!doomed}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
      >
        <AlertDialogContent
          // The menu item that opened the dialog is gone: without this, the focus lands on body.
          onCloseAutoFocus={(e) => {
            const trigger = deleteTrigger.current;
            if (!trigger) return;
            e.preventDefault();
            trigger.focus();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {doomed?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              This terminates the VM and deletes its disk. The agent keeps its
              identity. You can't undo this.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel asChild>
              <Button type="button" variant="secondary">
                Cancel
              </Button>
            </AlertDialogCancel>
            <AlertDialogAction asChild>
              <Button
                type="button"
                variant="utility"
                tone="danger"
                onClick={() => doomed && onAction(doomed, "delete")}
              >
                Delete
              </Button>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** Before the first answer: loading, or the reason there is none. */
export function FirstLoad({
  what,
  error,
  onRetry,
}: {
  /** What the page lists: "VMs", "agents". */
  what: string;
  error: string | null;
  onRetry: () => void;
}) {
  if (!error) {
    return (
      <p role="status" className="text-body2 text-text-secondary">
        Loading {what}…
      </p>
    );
  }
  return (
    <Alert tone="danger" className="items-center justify-between">
      <p>
        Could not load {what}. {error}
      </p>
      <Button variant="secondary" size="sm" onClick={onRetry}>
        Retry
      </Button>
    </Alert>
  );
}

function VmTable({
  vms,
  busyIds,
  onAction,
  onSetAutoStop,
  onSetAutoStart,
  onConfirmDelete,
  onConfirmStart,
}: {
  vms: Vm[];
  busyIds: ReadonlySet<string>;
  onAction: (vm: Vm, action: VmAction) => void;
  onSetAutoStop: (vm: Vm, hours: number) => void;
  onSetAutoStart: (vm: Vm, on: boolean) => void;
  onConfirmDelete: (id: string, trigger: HTMLElement | null) => void;
  onConfirmStart: (id: string) => void;
}) {
  return (
    <div className="overflow-x-auto rounded-card border border-surface-border-primary">
      <table className="w-full min-w-[76rem] border-collapse text-left">
        <thead className="bg-surface-secondary">
          <tr>
            {HEADERS.map((header) => (
              <th
                key={header}
                scope="col"
                className="px-4 py-2 text-caption1 font-medium text-text-secondary"
              >
                {header}
              </th>
            ))}
            <th scope="col" className="px-4 py-2">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {vms.map((vm) => (
            <VmRow
              key={vm.id}
              vm={vm}
              busy={busyIds.has(vm.id)}
              onAction={onAction}
              onSetAutoStop={(hours) => onSetAutoStop(vm, hours)}
              onSetAutoStart={(on) => onSetAutoStart(vm, on)}
              onConfirmDelete={(trigger) => onConfirmDelete(vm.id, trigger)}
              onConfirmStart={() => onConfirmStart(vm.id)}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Notice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-card border border-dashed border-surface-border-secondary px-6 py-10 text-center">
      <h2 className="font-heading text-subtitle font-medium text-text-primary">
        {title}
      </h2>
      <p className="max-w-md text-body2 text-text-secondary">{children}</p>
    </div>
  );
}

function VmRow({
  vm,
  busy,
  onAction,
  onSetAutoStop,
  onSetAutoStart,
  onConfirmDelete,
  onConfirmStart,
}: {
  vm: Vm;
  busy: boolean;
  onAction: (vm: Vm, action: VmAction) => void;
  onSetAutoStop: (hours: number) => void;
  onSetAutoStart: (on: boolean) => void;
  onConfirmDelete: (trigger: HTMLElement | null) => void;
  onConfirmStart: () => void;
}) {
  const expired = vm.setup === "expired";
  const actions = useRef<HTMLTableCellElement>(null);
  return (
    <tr
      data-vm-id={vm.id}
      className="border-t border-surface-border-primary align-top first:border-t-0"
    >
      <th
        scope="row"
        className="px-4 py-3 text-left text-body2 font-medium text-text-primary"
      >
        {vm.name}
      </th>
      <td className="px-4 py-3 text-body2 break-all text-text-secondary">
        {vm.agents.length === 0 ? (
          "No agents"
        ) : (
          <ul>
            {vm.agents.map((agent) => (
              <li key={agent.id} title={agent.agent_id}>
                {agent.name}
              </li>
            ))}
          </ul>
        )}
      </td>
      {/* The stored creator of a project VM is data only. */}
      <td className="px-4 py-3 text-body2 break-all text-text-secondary">
        {vm.project_id !== null ? "Project" : (vm.creator ?? "Unknown")}
      </td>
      <td className="px-4 py-3 text-body2 break-all text-text-secondary">{vm.project}</td>
      <td className="px-4 py-3">
        <span className="flex flex-wrap items-center gap-2 text-body2 text-text-primary">
          {vm.instance_type}
          {vm.sev_snp ? (
            <Badge tone="enclave">
              <ShieldCheckIcon aria-hidden />
              Confidential
            </Badge>
          ) : null}
        </span>
      </td>
      <td className="px-4 py-3">
        <Badge tone={STATE_TONE[vm.state] ?? "neutral"}>{vm.state}</Badge>
        <p
          className={cn(
            "mt-1 text-caption1",
            expired ? "text-accent-danger" : "text-text-secondary",
          )}
        >
          Setup {vm.setup}
          {expired ? ". Delete this VM and create it again." : null}
        </p>
      </td>
      <td className="px-4 py-3 text-body2 text-text-secondary">
        {vm.public_ip ?? "None"}
      </td>
      <td className="px-4 py-3 text-body2 text-text-secondary">
        <time dateTime={vm.launched_at}>{launchedLabel(vm.launched_at)}</time>
      </td>
      <td ref={actions} className="px-4 py-3">
        <div className="flex flex-wrap items-center justify-end gap-3">
          <AutoStopControl vm={vm} busy={busy} onSet={onSetAutoStop} />
          <AutoStartControl vm={vm} busy={busy} onSet={onSetAutoStart} />
          <VmActionsMenu
            vm={vm}
            busy={busy}
            onSelect={(action) => {
              if (action === "delete")
                onConfirmDelete(
                  actions.current?.querySelector<HTMLElement>('[aria-haspopup="menu"]') ?? null,
                );
              else if (action === "start") onConfirmStart();
              else onAction(vm, action);
            }}
          />
        </div>
      </td>
    </tr>
  );
}

/** "Auto-start on mention": starts a stopped VM when one of its agents is mentioned. */
function AutoStartControl({
  vm,
  busy,
  onSet,
}: {
  vm: Vm;
  busy: boolean;
  onSet: (on: boolean) => void;
}) {
  const id = useId();
  return (
    <label htmlFor={id} className="flex items-center gap-1.5 text-caption1 font-medium text-text-secondary">
      <input
        id={id}
        type="checkbox"
        checked={vm.auto_start_on_mention ?? false}
        disabled={busy}
        onChange={(e) => onSet(e.target.checked)}
        className="h-3.5 w-3.5"
      />
      Auto-start<span className="sr-only"> on mention of {vm.name}</span>
    </label>
  );
}

/** "Auto-stop [N] hs [Set]": the hours of uptime after which the VM stops itself. */
function AutoStopControl({
  vm,
  busy,
  onSet,
}: {
  vm: Vm;
  busy: boolean;
  onSet: (hours: number) => void;
}) {
  const id = useId();
  const current = initialAutoStopHours(vm.auto_stop_hours);
  const [text, setText] = useState(current);
  // A set or a refresh brings a new value from the server: show it.
  useEffect(() => setText(current), [current]);
  const hours = parseAutoStopHours(text);

  // A VM from before the registry reads only its tag: its hours cannot change.
  if (vm.registered === false) {
    return (
      <span
        className="text-caption1 whitespace-nowrap text-text-secondary"
        title="Recreate the VM to change its auto-stop"
      >
        Auto-stop {current} hs
      </span>
    );
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (hours !== null) onSet(hours);
  };

  return (
    <form onSubmit={submit} className="flex items-center gap-1.5">
      <label htmlFor={id} className="text-caption1 font-medium text-text-secondary">
        Auto-stop<span className="sr-only"> hours of {vm.name}</span>
      </label>
      <Input
        id={id}
        type="number"
        inputMode="numeric"
        min={1}
        max={168}
        step={1}
        value={text}
        onChange={(e) => setText(e.target.value)}
        disabled={busy}
        aria-invalid={hours === null}
        className="h-7 w-16 px-2"
      />
      <span className="text-caption1 text-text-secondary" aria-hidden>
        hs
      </span>
      <Button
        type="submit"
        size="xs"
        variant="secondary"
        disabled={busy || hours === null || text === current}
        aria-label={`Set auto-stop of ${vm.name}`}
      >
        Set
      </Button>
    </form>
  );
}
