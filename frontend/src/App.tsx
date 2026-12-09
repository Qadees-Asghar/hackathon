import { useEffect, useState } from "react";

const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:4000/api";

type Health = { status: string; db: string } | null;

// Step 1 placeholder: proves the build works and the API is reachable from the browser (CORS).
export function App() {
  const [health, setHealth] = useState<Health>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch(`${API_URL}/health`)
      .then((r) => r.json())
      .then((body) => setHealth(body.data))
      .catch((e: Error) => setError(e.message));
  }, []);

  return (
    <main className="app">
      <h1>SyncGuard</h1>
      <p>API: {API_URL}</p>
      {error && <p className="error">API unreachable: {error}</p>}
      {health && (
        <p>
          status {health.status}, db {health.db}
        </p>
      )}
    </main>
  );
}
