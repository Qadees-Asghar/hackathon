# Phase 4 - Swagger, Postman, cURL examples, demo script

Date: 2026-12-09. Branch: `feat/phase4-api-docs`. PR: see [README](README.md).

## Goal

The submission material the challenge asks for: build/run steps, cURL and Postman examples with
sample data, plus Swagger (a nice-to-have) and a runnable demo.

## Delivered

| Item | Where |
|---|---|
| OpenAPI 3 spec + Swagger UI | `backend/src/docs/`, served at `/api/docs` and `/api/docs/openapi.json` |
| Postman collection (8 folders, 34 requests, tests on every request, chained variables) | `postman/SyncGuard.postman_collection.json` |
| cURL examples with sample data and responses | `docs/API_EXAMPLES.md` |
| Terminal demo of the whole scenario | `scripts/demo.sh` |
| README "Try it" section | `README.md` |

## Verification

- `npm run verify`: 88 tests (3 new in `docs.test.ts`), build, `npm audit --audit-level=high` pass.
- `docs.test.ts` fails if a served route is missing from the spec or vice versa, and calls every
  documented route to confirm it exists, so the docs cannot drift from the code.
- Swagger UI loaded in a browser against the running server; no CSP or console errors.
- `scripts/demo.sh` ran end to end against the live server; every step gave the expected outcome
  (applied, conflict_resolved with title=incoming and priority=merged, convergence at v3, 409 on REJECT).
- `docs/API_EXAMPLES.md` responses come from that run (some abridged).
- Postman collection: JSON, all 36 scripts parse, every `{{variable}}` is declared and set by an
  earlier request. **Not yet executed with newman/Postman** (running `npx newman` was blocked by
  the session's permission policy). Run it once in Postman before the demo.

## Decisions

- Spec is a typed TS module (no YAML parser dependency); the drift test keeps it honest.
- Swagger UI gets a relaxed CSP on `/api/docs` only; the rest of the API keeps helmet defaults.
- Demo script uses `node` for JSON instead of `jq`, since Node is already required.
- `swagger-ui-express` pulls `@scarf/scarf` (usage telemetry); its postinstall stays blocked.

## Known limitations

- cURL examples are bash; PowerShell users should use Postman or Git Bash.

## Handoff

- Run the Postman collection once (Postman: Run collection, or `npx newman run postman/...`)
  and note the result in the PR.
- Next: deployment (Neon/Render or Railway) so judges get a live URL; the README then links it.
- Hozaifa's frontend can use `/api/docs` to explore the API.
