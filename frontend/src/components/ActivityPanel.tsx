import { useCallback, useEffect, useState } from "react";
import { api, describeError } from "../api/client";
import type { AuditItem, ConflictItem, FieldDecision, FieldValue } from "../api/types";
import { OutcomeBadge, StrategyTag, WinnerBadge } from "./Badges";
import { SyncIcon } from "./Icons";

interface Props {
  apiKey: string | null;
  /** Only show activity from clients registered in this demo session. */
  sessionClientIds: Set<string>;
  titleOf: (recordId: string | null) => string;
  refreshKey: number;
}

type Tab = "conflicts" | "audit";

export function formatValue(v: FieldValue | undefined) {
  if (v === null || v === undefined) return <span className="val val-null">null</span>;
  if (typeof v === "string") return <span className="val">"{v}"</span>;
  return <span className="val">{String(v)}</span>;
}

/** Marks the side whose value ended up in the result. */
function Cell({ value, role, decision }: { value: FieldValue; role: "server" | "incoming"; decision: FieldDecision }) {
  const won = decision.winner === role || (decision.winner === "merged" && role === "incoming") || decision.winner === "same";
  const lost = (decision.winner === "incoming" && role === "server") || (decision.winner === "server" && role === "incoming");
  const cls = decision.winner === "same" ? "val" : won ? "val val-win" : lost ? "val val-lose" : "val";
  if (value === null || value === undefined) return <span className={`${cls} val-null`}>null</span>;
  return <span className={cls}>{typeof value === "string" ? `"${value}"` : String(value)}</span>;
}

const when = (iso: string) => new Date(iso).toLocaleTimeString([], { hour12: false });

function ConflictCard({ c, title }: { c: ConflictItem; title: string }) {
  const collided = c.fieldDecisions.filter((d) => d.winner === "incoming" || d.winner === "server").length;
  return (
    <article className="conflict">
      <div className="conflict-head">
        <span className="title">{title}</span>
        <span className="muted">by {c.clientName}</span>
        <StrategyTag strategy={c.strategy} />
        <span className="versions" title="base version -> server version -> result version">
          <span className="v">v{c.baseVersion}</span>
          <span aria-hidden="true">-&gt;</span>
          <span className="v">v{c.serverVersion}</span>
          <span aria-hidden="true">-&gt;</span>
          <span className="v v-result">{c.resultVersion === null ? "not written" : `v${c.resultVersion}`}</span>
        </span>
        <span className="muted" style={{ fontSize: 12 }}>
          {collided} collided, {c.fieldDecisions.length - collided} clean
        </span>
        <span className="subtle mono" style={{ marginLeft: "auto" }}>
          {when(c.createdAt)}
        </span>
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Field</th>
              <th>Base</th>
              <th>Server</th>
              <th>Incoming</th>
              <th>Result</th>
              <th>Winner</th>
              <th>Reason</th>
            </tr>
          </thead>
          <tbody>
            {c.fieldDecisions.map((d) => (
              <tr key={d.field}>
                <td className="mono">{d.field === "_deleted" ? "deleted" : d.field}</td>
                <td>{formatValue(d.base)}</td>
                <td>
                  <Cell value={d.server} role="server" decision={d} />
                </td>
                <td>
                  <Cell value={d.incoming} role="incoming" decision={d} />
                </td>
                <td>{formatValue(d.result)}</td>
                <td>
                  <WinnerBadge winner={d.winner} />
                </td>
                <td className="reason">{d.reason}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </article>
  );
}

function AuditTable({ items, titleOf }: { items: AuditItem[]; titleOf: Props["titleOf"] }) {
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>Time</th>
            <th>Client</th>
            <th>Op</th>
            <th>Record</th>
            <th>Base</th>
            <th>Result</th>
            <th>Strategy</th>
            <th>Outcome</th>
            <th>Payload</th>
          </tr>
        </thead>
        <tbody>
          {items.map((a) => (
            <tr key={a.id}>
              <td className="mono">{when(a.createdAt)}</td>
              <td>{a.clientName}</td>
              <td>
                <span className="tag">{a.type}</span>
              </td>
              <td>{titleOf(a.recordId)}</td>
              <td className="mono">{a.baseVersion === null ? "-" : `v${a.baseVersion}`}</td>
              <td className="mono">{a.resultVersion === null ? "-" : `v${a.resultVersion}`}</td>
              <td>{a.strategy ? <StrategyTag strategy={a.strategy} /> : <span className="subtle">-</span>}</td>
              <td>
                <OutcomeBadge outcome={a.outcome} />
              </td>
              <td className="mono subtle" style={{ maxWidth: 260, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {a.payload ? JSON.stringify(a.payload) : "-"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ActivityPanel({ apiKey, sessionClientIds, titleOf, refreshKey }: Props) {
  const [tab, setTab] = useState<Tab>("conflicts");
  const [conflicts, setConflicts] = useState<ConflictItem[]>([]);
  const [audit, setAudit] = useState<AuditItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!apiKey) return;
    setLoading(true);
    try {
      const [c, a] = await Promise.all([api.conflicts(apiKey, { limit: 100 }), api.audit(apiKey, { limit: 100 })]);
      setConflicts(c.items.filter((i) => sessionClientIds.has(i.clientId)));
      setAudit(a.items.filter((i) => sessionClientIds.has(i.clientId)));
      setError(null);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setLoading(false);
    }
  }, [apiKey, sessionClientIds]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  return (
    <section className="card section" aria-label="Server activity">
      <header className="card-header">
        <h2 className="card-title">Server activity</h2>
        <div className="tabs" role="tablist">
          <button type="button" role="tab" className="tab" aria-selected={tab === "conflicts"} onClick={() => setTab("conflicts")}>
            Conflicts<span className="count">{conflicts.length}</span>
          </button>
          <button type="button" role="tab" className="tab" aria-selected={tab === "audit"} onClick={() => setTab("audit")}>
            Audit log<span className="count">{audit.length}</span>
          </button>
        </div>
        <span className="muted" style={{ fontSize: 12, marginLeft: "auto" }}>
          This session only, newest first
        </span>
        <button type="button" className="btn btn-sm" disabled={!apiKey || loading} onClick={() => void load()}>
          <SyncIcon size={12} className={loading ? "spin" : undefined} />
          Refresh
        </button>
      </header>
      {error && (
        <div className="banner banner-error" role="alert" style={{ marginBottom: 12 }}>
          {error}
        </div>
      )}
      {tab === "conflicts" &&
        (conflicts.length === 0 ? (
          <div className="empty">
            <strong>No conflicts yet</strong>
            Take both devices offline, edit the same task on each, then sync them one after the other.
          </div>
        ) : (
          conflicts.map((c) => <ConflictCard key={c.id} c={c} title={titleOf(c.recordId)} />)
        ))}
      {tab === "audit" &&
        (audit.length === 0 ? (
          <div className="empty">
            <strong>No operations yet</strong>
            Every push attempt appears here with its outcome.
          </div>
        ) : (
          <AuditTable items={audit} titleOf={titleOf} />
        ))}
    </section>
  );
}
