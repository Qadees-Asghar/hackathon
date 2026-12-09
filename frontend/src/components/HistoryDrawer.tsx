import { useEffect, useState } from "react";
import { api, describeError } from "../api/client";
import type { RecordData, RecordHistory } from "../api/types";
import { formatValue } from "./ActivityPanel";
import { CloseIcon } from "./Icons";

interface Props {
  apiKey: string;
  recordId: string;
  title: string;
  clientName: (clientId: string | null) => string;
  onClose: () => void;
}

const changedKeys = (prev: RecordData | undefined, next: RecordData) =>
  new Set(Object.keys(next).filter((k) => !prev || prev[k] !== next[k]));

export function HistoryDrawer({ apiKey, recordId, title, clientName, onClose }: Props) {
  const [history, setHistory] = useState<RecordHistory | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    api
      .history(apiKey, recordId)
      .then((h) => live && setHistory(h))
      .catch((err) => live && setError(describeError(err)));
    return () => {
      live = false;
    };
  }, [apiKey, recordId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <>
      <div className="overlay" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-modal="true" aria-label={`History of ${title}`}>
        <header className="card-header">
          <div className="device-meta">
            <h2 className="card-title">Version history</h2>
            <span className="mono">
              {title} - {recordId}
            </span>
          </div>
          <button type="button" className="btn btn-icon" style={{ marginLeft: "auto" }} aria-label="Close" onClick={onClose}>
            <CloseIcon />
          </button>
        </header>
        <div className="drawer-body">
          {error && <div className="banner banner-error">{error}</div>}
          {!history && !error && <p className="muted">Loading...</p>}
          {history && (
            <ol className="timeline">
              {[...history.versions].reverse().map((v, i, arr) => {
                const prev = arr[i + 1];
                const changed = changedKeys(prev?.data, v.data);
                return (
                  <li key={v.version} className="timeline-item">
                    <div className="timeline-head">
                      <span className="tag">v{v.version}</span>
                      <span className="tag">{v.opType}</span>
                      {v.deleted && <span className="badge tone-gray">deleted</span>}
                      <span>{clientName(v.clientId)}</span>
                      <span className="subtle mono" style={{ marginLeft: "auto" }}>
                        seq {v.changeSeq} - {new Date(v.createdAt).toLocaleTimeString([], { hour12: false })}
                      </span>
                    </div>
                    <dl className="kv">
                      {Object.entries(v.data).map(([k, val]) => (
                        <div key={k} style={{ display: "contents" }}>
                          <dt className="mono">{k}</dt>
                          <dd>
                            <span className={prev && changed.has(k) ? "changed" : undefined}>{formatValue(val)}</span>
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </li>
                );
              })}
            </ol>
          )}
        </div>
      </aside>
    </>
  );
}
