import { useState, type FormEvent, type KeyboardEvent } from "react";
import type { RecordData } from "../api/types";
import { asTask, changedFields, STATUSES, type TaskData, type TaskStatus, type TaskView } from "../sync/model";
import { PendingBadge } from "./Badges";
import { CheckIcon, EditIcon, HistoryIcon, TrashIcon } from "./Icons";

interface Props {
  deviceName: string;
  tasks: TaskView[];
  creating: boolean;
  onCancelCreate: () => void;
  onCreate: (data: TaskData) => void;
  onUpdate: (id: string, patch: RecordData) => void;
  onDelete: (id: string) => void;
  onHistory: (task: TaskView) => void;
  showDeleted: boolean;
}

const EMPTY: TaskData = { title: "", status: "open", priority: 1, assignee: "" };

const STATUS_TONE: Record<TaskStatus, string> = { open: "tone-blue", done: "tone-green", blocked: "tone-red" };

function TaskForm({
  initial,
  idPrefix,
  onSubmit,
  onCancel,
  submitLabel,
}: {
  initial: TaskData;
  idPrefix: string;
  onSubmit: (data: TaskData) => void;
  onCancel: () => void;
  submitLabel: string;
}) {
  const [form, setForm] = useState<TaskData>(initial);
  const valid = form.title.trim().length > 0 && Number.isInteger(form.priority);

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (valid) onSubmit({ ...form, title: form.title.trim(), assignee: form.assignee.trim() });
  };

  const onKey = (e: KeyboardEvent) => {
    // Buttons handle Enter themselves (otherwise Enter on Cancel would save).
    if (e.target instanceof HTMLButtonElement) return;
    if (e.key === "Enter") submit();
    if (e.key === "Escape") onCancel();
  };

  return (
    <tr className="row-editing" onKeyDown={onKey}>
      <td>
        <label className="visually-hidden" htmlFor={`${idPrefix}-title`}>
          Title
        </label>
        <input
          id={`${idPrefix}-title`}
          className="input"
          value={form.title}
          maxLength={200}
          placeholder="Task title"
          autoFocus
          onChange={(e) => setForm({ ...form, title: e.target.value })}
        />
      </td>
      <td>
        <label className="visually-hidden" htmlFor={`${idPrefix}-status`}>
          Status
        </label>
        <select
          id={`${idPrefix}-status`}
          className="select"
          value={form.status}
          onChange={(e) => setForm({ ...form, status: e.target.value as TaskStatus })}
        >
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </td>
      <td>
        <label className="visually-hidden" htmlFor={`${idPrefix}-priority`}>
          Priority
        </label>
        <input
          id={`${idPrefix}-priority`}
          className="input input-num"
          type="number"
          step={1}
          value={Number.isNaN(form.priority) ? "" : form.priority}
          onChange={(e) => setForm({ ...form, priority: e.target.value === "" ? NaN : Math.trunc(Number(e.target.value)) })}
        />
      </td>
      <td>
        <label className="visually-hidden" htmlFor={`${idPrefix}-assignee`}>
          Assignee
        </label>
        <input
          id={`${idPrefix}-assignee`}
          className="input"
          value={form.assignee}
          maxLength={100}
          placeholder="Unassigned"
          onChange={(e) => setForm({ ...form, assignee: e.target.value })}
        />
      </td>
      <td className="col-num" />
      <td className="col-actions">
        <button type="button" className="btn btn-primary btn-sm" disabled={!valid} onClick={() => submit()}>
          <CheckIcon size={14} />
          {submitLabel}
        </button>{" "}
        <button type="button" className="btn btn-sm" onClick={onCancel}>
          Cancel
        </button>
      </td>
    </tr>
  );
}

export function TaskTable({ deviceName, tasks, creating, onCancelCreate, onCreate, onUpdate, onDelete, onHistory, showDeleted }: Props) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const visible = tasks.filter((t) => showDeleted || !t.deleted);

  return (
    <div className="table-wrap">
      <table className="table" aria-label={`${deviceName} local tasks`}>
        <thead>
          <tr>
            <th style={{ width: "36%" }}>Title</th>
            <th>Status</th>
            <th>Priority</th>
            <th>Assignee</th>
            <th className="col-num">Ver</th>
            <th className="col-actions">
              <span className="visually-hidden">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {creating && (
            <TaskForm
              idPrefix={`${deviceName}-new`}
              initial={EMPTY}
              submitLabel="Add"
              onCancel={onCancelCreate}
              onSubmit={(data) => {
                onCreate(data);
                onCancelCreate();
              }}
            />
          )}
          {visible.map((t) => {
            const task = asTask(t.data);
            if (editingId === t.id) {
              return (
                <TaskForm
                  key={t.id}
                  idPrefix={`${deviceName}-${t.id}`}
                  initial={task}
                  submitLabel="Save"
                  onCancel={() => setEditingId(null)}
                  onSubmit={(data) => {
                    onUpdate(t.id, changedFields(t.data, { ...data }));
                    setEditingId(null);
                  }}
                />
              );
            }
            return (
              <tr key={t.id} className={t.deleted ? "row-deleted" : undefined}>
                <td>
                  <div className="task-title">{task.title || <span className="subtle">Untitled</span>}</div>
                  {(t.pending || t.deleted) && (
                    <div style={{ marginTop: 2, display: "flex", gap: 6 }}>
                      {t.pending && <PendingBadge type={t.pending} />}
                      {t.deleted && !t.pending && <span className="badge tone-gray">deleted</span>}
                    </div>
                  )}
                </td>
                <td>
                  <span className={`badge ${STATUS_TONE[task.status]}`}>{task.status}</span>
                </td>
                <td className="num">{task.priority}</td>
                <td>{task.assignee || <span className="subtle">-</span>}</td>
                <td className="col-num mono" title={t.version === 0 ? "Not on the server yet" : `Server version ${t.version}`}>
                  {t.version === 0 ? "-" : `v${t.version}`}
                </td>
                <td className="col-actions">
                  <button
                    type="button"
                    className="btn-icon btn"
                    title="Edit"
                    aria-label={`Edit ${task.title}`}
                    disabled={t.deleted}
                    onClick={() => setEditingId(t.id)}
                  >
                    <EditIcon />
                  </button>
                  <button
                    type="button"
                    className="btn-icon btn"
                    title="History"
                    aria-label={`History of ${task.title}`}
                    disabled={t.version === 0}
                    onClick={() => onHistory(t)}
                  >
                    <HistoryIcon />
                  </button>
                  <button
                    type="button"
                    className="btn-icon btn btn-danger"
                    title="Delete"
                    aria-label={`Delete ${task.title}`}
                    disabled={t.deleted}
                    onClick={() => onDelete(t.id)}
                  >
                    <TrashIcon />
                  </button>
                </td>
              </tr>
            );
          })}
          {visible.length === 0 && !creating && (
            <tr>
              <td colSpan={6} className="empty">
                <strong>No tasks on this device</strong>
                Create one, or sync to receive tasks from the other device.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
