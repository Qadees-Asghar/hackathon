# Phase 7 - Two-device demo page

Date: 2026-12-09. Branch: `feat/phase7-demo-page`.

## Delivered

- `backend/public/demo/` (plain HTML + JS, no build), served at `/demo` and included in the Docker image.
- Two panels (Laptop A priority 10, Phone B priority 1), each a real client with its own API key and local copy.
- Online/offline toggle per device; offline edits queue locally (edits to one record coalesce into one
  operation carrying only changed fields); Sync pushes then pulls.
- Strategy selector (LWW, PRIORITY, REJECT); per-operation outcome log; conflict log with per-field decisions.
- Built outside `frontend/`, which stays Hozaifa's.

## Verification

- Test: `/demo/` and `demo.js` are served (deploy.test.ts).
- In the browser against the dev server: added a task by clicking; ran the offline scenario (both offline,
  A edits title, B edits title + priority, A then B sync): B got `conflict_resolved` v3, both devices
  converged to identical data, the conflict log showed title -> incoming and priority -> merged. No console errors.

## Known limitations

- No live push from server to browser: a device sees others' changes when it syncs.
- The page lists every task in the database, including leftovers from earlier runs.

## Handoff

- Demo: open `<url>/demo`, click Reset devices, add a task, sync B, take both offline, edit, bring A online, then B.
