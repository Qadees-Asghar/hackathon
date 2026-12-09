import express from "express";
import { Pool } from "pg";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error("DATABASE_URL is not set");
  process.exit(1);
}

const port = Number(process.env.PORT ?? 3000);

// Neon requires TLS. The connection string from Neon already contains sslmode=require,
// which pg honours. A local Docker Postgres works without TLS.
const pool = new Pool({
  connectionString: databaseUrl,
  max: 5,
  connectionTimeoutMillis: 5000,
});

// Without this listener, an idle pooled connection that drops (DB restart, Neon autosuspend)
// emits an unhandled 'error' event and crashes the process.
pool.on("error", (err) => {
  console.error("idle pg client error:", err.message);
});

const app = express();

app.get("/health", async (_req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ status: "ok", db: "ok" });
  } catch (err) {
    // Log the error server-side only; never echo connection details to the client.
    console.error("health check failed:", (err as Error).message);
    res.status(503).json({ status: "error", db: "unreachable" });
  }
});

const server = app.listen(port, () => {
  console.log(`deploy-spike listening on port ${port}`);
});

function shutdown() {
  server.close(() => {
    pool.end().finally(() => process.exit(0));
  });
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
