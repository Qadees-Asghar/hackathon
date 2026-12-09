// One simulated device ("Laptop A" or "Phone B"): its registered client, local copy,
// offline queue and the push-then-pull sync cycle. State persists in localStorage.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError, describeError, NetworkError } from "../api/client";
import type { OperationResult, Strategy } from "../api/types";
import {
  applyPushResults,
  applyServerRecords,
  enqueueCreate,
  enqueueDelete,
  enqueueUpdate,
  viewTasks,
  type BaseRecord,
  type PendingOp,
  type TaskData,
  type TaskView,
} from "./model";
import type { RecordData } from "../api/types";

export interface KnownClient {
  clientId: string;
  name: string;
  priority: number;
}

export interface SyncReport {
  at: string;
  strategy: Strategy;
  results: OperationResult[];
  pulled: number;
}

export interface DeviceState {
  client: { clientId: string; apiKey: string; name: string; priority: number } | null;
  /** Every client this device registered in the current session (priority changes re-register). */
  clients: KnownClient[];
  online: boolean;
  records: Record<string, BaseRecord>;
  queue: PendingOp[];
  /** Change-feed position this device has seen. Null until the session start is known. */
  cursor: number | null;
  lastSyncAt: string | null;
  lastReport: SyncReport | null;
  error: string | null;
}

export interface DeviceConfig {
  key: "A" | "B";
  name: string;
  defaultPriority: number;
}

export type Notify = (kind: "info" | "success" | "warning" | "error", title: string, detail?: string) => void;

const STORAGE_VERSION = 1;
const storageKey = (key: string) => `syncguard.device.${key}.v${STORAGE_VERSION}`;

const emptyState = (): DeviceState => ({
  client: null,
  clients: [],
  online: true,
  records: {},
  queue: [],
  cursor: null,
  lastSyncAt: null,
  lastReport: null,
  error: null,
});

function load(key: string): DeviceState {
  try {
    const raw = localStorage.getItem(storageKey(key));
    if (raw) return { ...emptyState(), ...(JSON.parse(raw) as Partial<DeviceState>) };
  } catch {
    // Corrupt storage: start clean.
  }
  return emptyState();
}

export function clearDeviceStorage(key: string): void {
  localStorage.removeItem(storageKey(key));
}

const MAX_PULL_PAGES = 20;

export function useDevice(config: DeviceConfig, strategy: Strategy, notify: Notify, onSynced: () => void) {
  const [state, setState] = useState<DeviceState>(() => load(config.key));
  const [syncing, setSyncing] = useState(false);
  const [registering, setRegistering] = useState(false);

  // Latest values for async code, so a sync never acts on a stale snapshot.
  const stateRef = useRef(state);
  stateRef.current = state;
  const strategyRef = useRef(strategy);
  strategyRef.current = strategy;
  const syncingRef = useRef(false);
  const rerunRef = useRef(false);
  const registeringRef = useRef(false);

  useEffect(() => {
    localStorage.setItem(storageKey(config.key), JSON.stringify(state));
  }, [config.key, state]);

  const register = useCallback(
    async (priority: number) => {
      if (registeringRef.current) return;
      registeringRef.current = true;
      setRegistering(true);
      try {
        const reg = await api.registerClient(config.name, priority);
        // A fresh session starts at the current end of the change feed, so leftovers from
        // earlier demo runs stay out of the way. "Full resync" pulls from 0 on demand.
        const me = await api.me(reg.apiKey);
        setState((s) => ({
          ...s,
          client: { clientId: reg.clientId, apiKey: reg.apiKey, name: reg.name, priority: reg.priority },
          clients: [...s.clients, { clientId: reg.clientId, name: reg.name, priority: reg.priority }],
          cursor: s.cursor ?? me.serverCursor,
          error: null,
        }));
      } catch (err) {
        setState((s) => ({ ...s, error: `Registration failed. ${describeError(err)}` }));
      } finally {
        registeringRef.current = false;
        setRegistering(false);
      }
    },
    [config.name],
  );

  // Register on first load.
  useEffect(() => {
    if (!state.client && !state.error) void register(config.defaultPriority);
  }, [state.client, state.error, register, config.defaultPriority]);

  const pullAll = useCallback(async (apiKey: string, since: number) => {
    let cursor = since;
    let pulled = 0;
    for (let page = 0; page < MAX_PULL_PAGES; page += 1) {
      const res = await api.pull(apiKey, { since: cursor, limit: 100 });
      pulled += res.changes.length;
      cursor = res.nextCursor;
      setState((s) => ({ ...s, records: applyServerRecords(s.records, res.changes) }));
      if (!res.hasMore) break;
    }
    return { cursor, pulled };
  }, []);

  const sync = useCallback(
    async (options: { fullResync?: boolean } = {}) => {
      const s = stateRef.current;
      if (!s.client || !s.online) return;
      if (syncingRef.current) {
        rerunRef.current = true;
        return;
      }
      syncingRef.current = true;
      setSyncing(true);
      const apiKey = s.client.apiKey;
      const usedStrategy = strategyRef.current;
      const batch = s.queue;
      const batchIds = new Set(batch.map((p) => p.op.operationId));
      let results: OperationResult[] = [];

      try {
        if (batch.length > 0) {
          setState((st) => ({ ...st, queue: st.queue.map((p) => (batchIds.has(p.op.operationId) ? { ...p, sent: true } : p)) }));
          const res = await api.push(
            apiKey,
            batch.map((p) => p.op),
            usedStrategy,
          );
          results = res.results;
          setState((st) => ({
            ...st,
            queue: st.queue.filter((p) => !batchIds.has(p.op.operationId)),
            records: applyPushResults(st.records, res.results),
          }));
        }

        const since = options.fullResync ? 0 : (stateRef.current.cursor ?? 0);
        const { cursor, pulled } = await pullAll(apiKey, since);
        const at = new Date().toISOString();
        setState((st) => ({
          ...st,
          cursor: Math.max(cursor, st.cursor ?? 0),
          lastSyncAt: at,
          lastReport: batch.length > 0 || pulled > 0 ? { at, strategy: usedStrategy, results, pulled } : st.lastReport,
          error: null,
        }));

        const notable = results.filter((r) => r.outcome !== "applied");
        for (const r of notable) {
          const kind = r.outcome === "rejected" || r.outcome === "invalid" ? "error" : r.outcome === "duplicate" ? "info" : "warning";
          notify(kind, `${config.name}: ${r.outcome.replace("_", " ")}`, r.error?.message ?? `Record now at v${r.version ?? "-"}`);
        }
      } catch (err) {
        let message = describeError(err);
        if (err instanceof NetworkError) message += ". Queued changes are kept and will be retried.";
        if (err instanceof ApiError && err.status === 401) message = "The server no longer knows this client. Use Reset session.";
        if (err instanceof ApiError && err.status === 400 && batch.length > 0) {
          // The whole batch failed validation; retrying the same ops cannot succeed.
          setState((st) => ({ ...st, queue: st.queue.filter((p) => !batchIds.has(p.op.operationId)) }));
          message += ". The rejected batch was discarded.";
        }
        setState((st) => ({ ...st, error: message }));
        notify("error", `${config.name}: sync failed`, message);
      } finally {
        syncingRef.current = false;
        setSyncing(false);
        onSynced();
      }

      if (rerunRef.current) {
        rerunRef.current = false;
        void sync();
      }
    },
    [config.name, notify, onSynced, pullAll],
  );

  // Online with local changes: sync shortly after each change.
  useEffect(() => {
    if (!state.online || !state.client || state.queue.every((p) => p.sent)) return;
    const t = window.setTimeout(() => void sync(), 250);
    return () => window.clearTimeout(t);
  }, [state.online, state.client, state.queue, sync]);

  const setOnline = useCallback(
    (online: boolean) => {
      setState((s) => ({ ...s, online }));
      if (online) window.setTimeout(() => void sync(), 0);
    },
    [sync],
  );

  const createTask = useCallback((data: TaskData) => {
    const id = crypto.randomUUID();
    setState((s) => ({ ...s, queue: enqueueCreate(s.queue, id, data) }));
  }, []);

  const updateTask = useCallback((id: string, patch: RecordData) => {
    setState((s) => ({ ...s, queue: enqueueUpdate(s.queue, s.records, id, patch) }));
  }, []);

  const deleteTask = useCallback((id: string) => {
    setState((s) => ({ ...s, queue: enqueueDelete(s.queue, s.records, id) }));
  }, []);

  const changePriority = useCallback(
    async (priority: number) => {
      await register(priority);
    },
    [register],
  );

  const tasks: TaskView[] = useMemo(() => viewTasks(state.records, state.queue), [state.records, state.queue]);

  return {
    config,
    state,
    tasks,
    syncing,
    registering,
    sync,
    setOnline,
    createTask,
    updateTask,
    deleteTask,
    changePriority,
    retryRegistration: () => {
      setState((s) => ({ ...s, error: null }));
    },
  };
}

export type Device = ReturnType<typeof useDevice>;
