import { useEffect, useState } from "react";
import type { OperationResult } from "../api/types";
import type { Device } from "../sync/useDevice";
import { asTask, type TaskView } from "../sync/model";
import { OutcomeBadge, StrategyTag } from "./Badges";
import { AlertIcon, LaptopIcon, PhoneIcon, PlusIcon, SyncIcon } from "./Icons";
import { TaskTable } from "./TaskTable";

interface Props {
  device: Device;
  kind: "laptop" | "phone";
  onHistory: (task: TaskView, device: Device) => void;
}

const time = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString([], { hour12: false }) : "never");

function describeResult(r: OperationResult, titleOf: (id: string) => string): string {
  const title = titleOf(r.recordId);
  if (r.outcome === "invalid") return `${title}: ${r.error?.code ?? "invalid"}`;
  if (r.outcome === "rejected") return `${title}: discarded, server kept v${r.version}`;
  if (r.outcome === "duplicate") return `${title}: already processed (${r.originalOutcome ?? "unknown"}), v${r.version}`;
  if (r.conflict?.fieldDecisions.some((d) => d.field === "_deleted" && d.result === true) && r.record?.deleted) {
    return `${title}: deleted, delete wins over the concurrent edit (v${r.version})`;
  }
  const decisions = r.conflict?.fieldDecisions.filter((d) => d.field !== "_deleted") ?? [];
  const collided = decisions.filter((d) => d.winner === "incoming" || d.winner === "server").map((d) => d.field);
  const tail = collided.length ? `, collided on ${collided.join(", ")}` : "";
  return `${title}: now v${r.version}${tail}`;
}

export function DevicePanel({ device, kind, onHistory }: Props) {
  const { state, tasks, syncing, registering, config } = device;
  const [creating, setCreating] = useState(false);
  const [showDeleted, setShowDeleted] = useState(false);
  const [priorityDraft, setPriorityDraft] = useState<string>(String(state.client?.priority ?? config.defaultPriority));

  useEffect(() => {
    if (state.client) setPriorityDraft(String(state.client.priority));
  }, [state.client]);

  const priorityValue = Number(priorityDraft);
  const priorityValid = priorityDraft !== "" && Number.isInteger(priorityValue) && priorityValue >= 0 && priorityValue <= 1000;
  const priorityChanged = priorityValid && state.client !== null && priorityValue !== state.client.priority;
  const pendingCount = state.queue.length;
  const deletedCount = tasks.filter((t) => t.deleted).length;
  const titleOf = (id: string) => asTask(tasks.find((t) => t.id === id)?.data ?? {}).title || id.slice(0, 8);
  const ready = state.client !== null;

  return (
    <section className={`card device ${state.online ? "" : "device-offline"}`} aria-label={config.name}>
      <header className="card-header">
        <div className="device-icon">{kind === "laptop" ? <LaptopIcon size={20} /> : <PhoneIcon size={20} />}</div>
        <div className="device-meta">
          <h2 className="card-title">{config.name}</h2>
          <span className="mono" title={state.client?.clientId}>
            {state.client ? `client ${state.client.clientId.slice(0, 8)}` : registering ? "registering..." : "not registered"}
          </span>
        </div>
        <div className="device-header-right">
          <form
            className="inline-field"
            onSubmit={(e) => {
              e.preventDefault();
              if (priorityChanged) void device.changePriority(priorityValue);
            }}
            title="Client priority, used by the FIELD_PRIORITY strategy. Priority is fixed at registration, so applying a new value registers a new client."
          >
            <label className="field-label" htmlFor={`${config.key}-priority`}>
              Priority
            </label>
            <input
              id={`${config.key}-priority`}
              className="input input-num"
              type="number"
              min={0}
              max={1000}
              step={1}
              value={priorityDraft}
              onChange={(e) => setPriorityDraft(e.target.value)}
            />
            {priorityChanged && (
              <button className="btn btn-sm" type="submit" disabled={registering}>
                Apply
              </button>
            )}
          </form>
          <div className="inline-field">
            <span className="field-label" id={`${config.key}-online-label`}>
              {state.online ? "Online" : "Offline"}
            </span>
            <button
              type="button"
              role="switch"
              className="switch"
              aria-checked={state.online}
              aria-labelledby={`${config.key}-online-label`}
              title={state.online ? "Go offline: changes are queued locally" : "Go online: queued changes sync"}
              onClick={() => device.setOnline(!state.online)}
            />
          </div>
        </div>
      </header>

      <div className="stats">
        <div className="stat">
          <div className="stat-label">Pending ops</div>
          <div className="stat-value" style={{ color: pendingCount ? "var(--amber)" : undefined }}>
            {pendingCount}
          </div>
        </div>
        <div className="stat">
          <div className="stat-label">Local tasks</div>
          <div className="stat-value">{tasks.length - deletedCount}</div>
        </div>
        <div className="stat">
          <div className="stat-label">Cursor</div>
          <div className="stat-value mono" title="Position in the server change feed this device has pulled up to">
            {state.cursor ?? "-"}
          </div>
        </div>
        <div className="stat">
          <div className="stat-label">Last sync</div>
          <div className="stat-value small">{time(state.lastSyncAt)}</div>
        </div>
      </div>

      <div className="toolbar">
        <button type="button" className="btn" disabled={!ready || creating} onClick={() => setCreating(true)}>
          <PlusIcon size={14} />
          New task
        </button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={!ready || !state.online || syncing}
          title={state.online ? "Push queued changes, then pull everything new" : "Go online to sync"}
          onClick={() => void device.sync()}
        >
          <SyncIcon size={14} className={syncing ? "spin" : undefined} />
          {syncing ? "Syncing" : "Sync now"}
        </button>
        <span className="spacer" />
        {deletedCount > 0 && (
          <label className="field-label inline-field">
            <input type="checkbox" checked={showDeleted} onChange={(e) => setShowDeleted(e.target.checked)} />
            Show deleted ({deletedCount})
          </label>
        )}
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          disabled={!ready || !state.online || syncing}
          title="Pull the whole dataset from cursor 0, as a brand-new client would"
          onClick={() => void device.sync({ fullResync: true })}
        >
          Full resync
        </button>
      </div>

      {state.error && (
        <div className="banner banner-error" role="alert">
          <AlertIcon size={16} />
          <span>{state.error}</span>
          {!state.client && (
            <button type="button" className="btn btn-sm" onClick={device.retryRegistration}>
              Retry
            </button>
          )}
        </div>
      )}
      {!state.online && (
        <div className="banner banner-info">
          Offline. Changes stay on this device until you go online{pendingCount ? ` (${pendingCount} queued)` : ""}.
        </div>
      )}

      <div style={{ marginTop: state.error || !state.online ? 12 : 0 }}>
        <TaskTable
          deviceName={config.name}
          tasks={tasks}
          creating={creating}
          showDeleted={showDeleted}
          onCancelCreate={() => setCreating(false)}
          onCreate={device.createTask}
          onUpdate={device.updateTask}
          onDelete={device.deleteTask}
          onHistory={(t) => onHistory(t, device)}
        />
      </div>

      <div className="report" aria-live="polite">
        <div className="report-header">
          <strong>Last sync</strong>
          {state.lastReport ? (
            <>
              <span>{time(state.lastReport.at)}</span>
              <StrategyTag strategy={state.lastReport.strategy} />
              <span>
                {state.lastReport.results.length} pushed, {state.lastReport.pulled} pulled
              </span>
            </>
          ) : (
            <span>nothing exchanged yet</span>
          )}
        </div>
        {state.lastReport && state.lastReport.results.length > 0 && (
          <ul className="report-list">
            {state.lastReport.results.map((r) => (
              <li key={r.operationId} className="report-item">
                <OutcomeBadge outcome={r.outcome} />
                <span className="detail" title={r.error?.message}>
                  {describeResult(r, titleOf)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
