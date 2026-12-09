# SyncGuard demo UI

A single page that simulates two devices, "Laptop A" and "Phone B", syncing tasks through the
SyncGuard API. Each device has its own local copy, an online/offline switch and a queue of changes
that have not reached the server yet. Below the devices, the server's conflict records and audit
log show what the server decided and why.

![Demo UI after the FIELD_MERGE_LWW run](docs/demo.png)

## Run it

The backend must be running first (see the root [README](../README.md): `docker compose up -d`,
then `npm run migration:run` and `npm run dev` in `backend/`).

```bash
cd frontend
npm ci
npm run dev          # http://localhost:5173
```

The API URL defaults to `http://localhost:4000/api`. To change it, copy `.env.example` to
`.env.local` and set `VITE_API_URL`. Use port 5173: it is the origin the backend allows by default
(`CORS_ORIGIN`).

Other commands: `npm run build` (type-check and production build), `npm run preview`.

## Demo click-path

The same steps are in the "Demo script" panel at the top of the page.

**1. Field merge, last write wins (default)**

1. Laptop A: **New task**, title "Buy milk", priority 2, **Add**. A is online, so it syncs (v1).
2. Phone B: **Sync now**. B now shows "Buy milk" at v1.
3. Switch both devices **Offline**.
4. A: edit the title to "Buy bread". B: edit the title to "Buy oat milk" and priority to 5.
   Both show "pending update".
5. Switch A **Online**: `applied`, v2.
6. Switch B **Online**: `conflict resolved`, v3. `priority` merged (only B changed it); `title`
   collided and B won because it reached the server later.
7. A: **Sync now**. Both devices show "Buy oat milk", priority 5, v3.
8. The **Conflicts** tab shows base -> server -> result versions and one row per field, with the
   winning value highlighted. The history button on the row shows v1, v2 and v3.

**2. Field merge, client priority**

1. Select **Merge + Priority**. Set Laptop A priority to 10 and click **Apply**.
2. Create a new task on A, sync B, then repeat steps 3 to 7 with new titles.
3. A's title survives (priority 10 beats 1); B's priority change still merges.

**3. Reject**

1. Select **Reject** and repeat with a fresh task.
2. A syncs first (`applied`), then B (`rejected`). Nothing is written for B; B's local copy is
   replaced by the server version, and B must redo its edit on top of it.

## How the simulator works

| Topic | Behaviour |
|---|---|
| Registration | On first load each device calls `POST /clients` and keeps its `clientId` and `apiKey` in `localStorage`. The key is sent as `Authorization: Bearer <apiKey>`. |
| Priority | Fixed at registration on the server, so **Apply** registers a new client with the new priority. Local data and the queue are kept. |
| Local copy | The last server state of each task, plus the queued changes on top. The table shows this local copy, not live server data. |
| Queue | Every create, edit and delete becomes an operation with a fresh `operationId`, the local version as `baseVersion` and only the changed fields. Edits to the same task that have not been sent yet are merged into one operation, so a device never conflicts with itself. |
| Sync | `POST /sync/push` with the queue and the selected strategy, then `GET /sync/pull` from the device's cursor until `hasMore` is false. Online devices sync automatically after each change. |
| Failures | If a push gets no answer, the queue is kept and retried with the same `operationId`s. The server answers `duplicate` for any operation it already applied, so a retry never applies a change twice. |
| Sessions | A new session starts at the current end of the change feed, so tasks from earlier runs do not appear. **Full resync** pulls everything from cursor 0, as a brand-new client would. **Reset session** registers both devices again and clears their local copies; it never deletes server data. |
| Activity | The Conflicts and Audit tabs call `GET /conflicts` and `GET /audit` and show only clients from this session. They refresh after every sync. |

## Code layout

| Path | Contents |
|---|---|
| `src/api/types.ts` | Types from `docs/API_CONTRACT.md` (v1.2) |
| `src/api/client.ts` | `fetch` wrapper: unwraps the envelope, separates server errors from network errors |
| `src/sync/model.ts` | Pure queue and local-copy logic (no React, no network) |
| `src/sync/useDevice.ts` | One device: registration, persistence, push/pull cycle |
| `src/components/` | Device panel, task table, conflict and audit views, history drawer, toasts |

No UI library and no state library: React, plain CSS with design tokens in `src/styles.css`, and
inline SVG icons.
