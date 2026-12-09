import { useCallback, useEffect, useMemo, useState } from "react";
import { api, API_URL } from "./api/client";
import type { Health, Strategy } from "./api/types";
import { STRATEGY_HELP, STRATEGY_SHORT } from "./components/Badges";
import { ActivityPanel } from "./components/ActivityPanel";
import { DevicePanel } from "./components/DevicePanel";
import { HistoryDrawer } from "./components/HistoryDrawer";
import { BookIcon, ResetIcon, ShieldIcon } from "./components/Icons";
import { Toasts, useToasts } from "./components/Toasts";
import { asTask, type TaskView } from "./sync/model";
import { clearDeviceStorage, useDevice, type Device, type DeviceConfig } from "./sync/useDevice";

const DEVICE_A: DeviceConfig = { key: "A", name: "Laptop A", defaultPriority: 1 };
const DEVICE_B: DeviceConfig = { key: "B", name: "Phone B", defaultPriority: 1 };
const STRATEGIES: Strategy[] = ["FIELD_MERGE_LWW", "FIELD_PRIORITY", "REJECT"];
const STRATEGY_KEY = "syncguard.strategy";
const HEALTH_INTERVAL_MS = 10_000;

function useHealth() {
  const [health, setHealth] = useState<Health | null>(null);
  const [reachable, setReachable] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    const check = () =>
      api
        .health()
        .then((h) => live && (setHealth(h), setReachable(true)))
        .catch(() => live && (setHealth(null), setReachable(false)));
    void check();
    const t = window.setInterval(check, HEALTH_INTERVAL_MS);
    return () => {
      live = false;
      window.clearInterval(t);
    };
  }, []);
  return { health, reachable };
}

function HealthPill() {
  const { health, reachable } = useHealth();
  const ok = reachable && health?.status === "ok";
  const label = reachable === null ? "Checking API" : !reachable ? "API unreachable" : ok ? "API connected" : "Database down";
  const dot = reachable === null ? "" : ok ? "dot-ok" : reachable ? "dot-warn" : "dot-bad";
  return (
    <span className="health" title={API_URL}>
      <span className={`dot ${dot}`} />
      {label}
      <span className="mono subtle">{API_URL.replace(/^https?:\/\//, "")}</span>
    </span>
  );
}

function DemoGuide() {
  return (
    <details className="card guide">
      <summary>
        <BookIcon size={16} />
        Demo script
        <span className="muted" style={{ fontWeight: 400 }}>
          three runs of the same offline edit, one per strategy
        </span>
      </summary>
      <div className="guide-grid">
        <div>
          <h3>1. Field merge, last write wins</h3>
          <ol>
            <li>Laptop A: New task "Buy milk", priority 2. Phone B: Sync now.</li>
            <li>Switch both devices offline.</li>
            <li>A: title "Buy bread". B: title "Buy oat milk", priority 5.</li>
            <li>A online (applied, v2). Then B online (conflict resolved, v3).</li>
            <li>A: Sync now. Both show v3. Check the conflict below.</li>
          </ol>
        </div>
        <div>
          <h3>2. Field merge, client priority</h3>
          <ol>
            <li>Select "Merge + Priority". Set A priority 10, Apply.</li>
            <li>Create a new task on A, sync B, then repeat the offline edits.</li>
            <li>Sync A, then B. A's title survives; B's priority still merges.</li>
          </ol>
        </div>
        <div>
          <h3>3. Reject</h3>
          <ol>
            <li>Select "Reject". Repeat the offline edits on a fresh task.</li>
            <li>Sync A (applied), then B (rejected).</li>
            <li>B now shows the server version; it must redo its edit on top of it.</li>
          </ol>
        </div>
      </div>
    </details>
  );
}

export function App() {
  const [strategy, setStrategy] = useState<Strategy>(() => {
    const saved = localStorage.getItem(STRATEGY_KEY) as Strategy | null;
    return saved && STRATEGIES.includes(saved) ? saved : "FIELD_MERGE_LWW";
  });
  const [refreshKey, setRefreshKey] = useState(0);
  const [historyOf, setHistoryOf] = useState<{ task: TaskView; device: Device } | null>(null);
  const { toasts, notify, dismiss } = useToasts();

  useEffect(() => localStorage.setItem(STRATEGY_KEY, strategy), [strategy]);

  const onSynced = useCallback(() => setRefreshKey((k) => k + 1), []);
  const a = useDevice(DEVICE_A, strategy, notify, onSynced);
  const b = useDevice(DEVICE_B, strategy, notify, onSynced);

  const sessionClients = useMemo(() => [...a.state.clients, ...b.state.clients], [a.state.clients, b.state.clients]);
  const sessionClientIds = useMemo(() => new Set(sessionClients.map((c) => c.clientId)), [sessionClients]);

  const titleOf = useCallback(
    (recordId: string | null) => {
      if (!recordId) return "-";
      const task = a.tasks.find((t) => t.id === recordId) ?? b.tasks.find((t) => t.id === recordId);
      return task ? asTask(task.data).title || "Untitled" : recordId.slice(0, 8);
    },
    [a.tasks, b.tasks],
  );

  const clientName = useCallback(
    (clientId: string | null) => {
      const c = sessionClients.find((x) => x.clientId === clientId);
      return c ? `${c.name} (priority ${c.priority})` : clientId ? `client ${clientId.slice(0, 8)}` : "unknown client";
    },
    [sessionClients],
  );

  const reset = () => {
    const pending = a.state.queue.length + b.state.queue.length;
    const message =
      pending > 0
        ? `${pending} queued change(s) have not reached the server and will be lost. Start a new session?`
        : "Start a new demo session? Both devices register as new clients and start with an empty local copy. Server data is not deleted.";
    if (!window.confirm(message)) return;
    clearDeviceStorage(DEVICE_A.key);
    clearDeviceStorage(DEVICE_B.key);
    window.location.reload();
  };

  const activityKey = a.state.client?.apiKey ?? b.state.client?.apiKey ?? null;

  return (
    <>
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">
            <ShieldIcon size={16} />
          </span>
          SyncGuard
          <span className="brand-sub">Two-device sync simulator</span>
        </div>
        <HealthPill />
        <span className="topbar-spacer" />
        <div className="inline-field">
          <span className="field-label" id="strategy-label">
            Strategy
          </span>
          <div className="segmented" role="radiogroup" aria-labelledby="strategy-label">
            {STRATEGIES.map((s) => (
              <button key={s} type="button" role="radio" aria-checked={strategy === s} title={STRATEGY_HELP[s]} onClick={() => setStrategy(s)}>
                {STRATEGY_SHORT[s]}
              </button>
            ))}
          </div>
        </div>
        <button type="button" className="btn" onClick={reset} title="Register both devices again and clear their local copies">
          <ResetIcon size={14} />
          Reset session
        </button>
      </header>

      <main className="page">
        <DemoGuide />
        <p className="muted" style={{ margin: "0 0 16px", fontSize: 13 }}>
          <strong style={{ color: "var(--text)" }}>{STRATEGY_SHORT[strategy]}:</strong> {STRATEGY_HELP[strategy]}
        </p>
        <div className="devices">
          <DevicePanel device={a} kind="laptop" onHistory={(task, device) => setHistoryOf({ task, device })} />
          <DevicePanel device={b} kind="phone" onHistory={(task, device) => setHistoryOf({ task, device })} />
        </div>
        <ActivityPanel apiKey={activityKey} sessionClientIds={sessionClientIds} titleOf={titleOf} refreshKey={refreshKey} />
        <p className="footer">
          Each device keeps its own local copy in this browser. API keys are stored in localStorage only. Sessions start at the
          current end of the server change feed; use Full resync to pull everything from cursor 0.
        </p>
      </main>

      {historyOf && historyOf.device.state.client && (
        <HistoryDrawer
          apiKey={historyOf.device.state.client.apiKey}
          recordId={historyOf.task.id}
          title={asTask(historyOf.task.data).title}
          clientName={clientName}
          onClose={() => setHistoryOf(null)}
        />
      )}
      <Toasts toasts={toasts} dismiss={dismiss} />
    </>
  );
}
