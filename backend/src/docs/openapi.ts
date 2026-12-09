/**
 * OpenAPI 3.0 description of the SyncGuard API, served at /api/docs.
 * Mirrors docs/API_CONTRACT.md (the source of truth). tests/integration/docs.test.ts
 * checks that every route the app serves is described here.
 */

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const envelope = (data: object) => ({
  type: 'object',
  required: ['success', 'data'],
  properties: { success: { type: 'boolean', example: true }, data },
});
const ok = (description: string, data: object) => ({
  description,
  content: { 'application/json': { schema: envelope(data) } },
});
const err = (description: string) => ({
  description,
  content: { 'application/json': { schema: ref('Error') } },
});
const uuidParam = {
  name: 'id',
  in: 'path',
  required: true,
  schema: { type: 'string', format: 'uuid' },
};
const q = (name: string, schema: object, description?: string) => ({ name, in: 'query', required: false, schema, description });
const strategyQuery = q('strategy', ref('Strategy'));
const idempotencyHeader = {
  name: 'Idempotency-Key',
  in: 'header',
  required: false,
  schema: { type: 'string', minLength: 8, maxLength: 64 },
  description: 'Used as the operationId. Send the same key on a retry to get the original result instead of a second write.',
};
const common401 = { 401: err('Missing or invalid API key') };
const common400 = { 400: err('Validation failed') };

export const openApiDocument = {
  openapi: '3.0.3',
  info: {
    title: 'SyncGuard API',
    version: '1.2.0',
    description:
      'Real-time data synchronization engine: versioned records, offline push/pull, conflict detection and ' +
      'resolution (FIELD_MERGE_LWW, FIELD_PRIORITY, REJECT), and a full audit trail.\n\n' +
      '**Try it:** call `POST /clients` to get an API key, click **Authorize**, paste the key, then use the other endpoints.\n\n' +
      'Conflicts are not errors: `POST /sync/push` always returns 200 with a per-operation `outcome`.',
  },
  servers: [{ url: '/api' }],
  tags: [
    { name: 'Health' },
    { name: 'Clients', description: 'Devices that sync, and their sync state' },
    { name: 'Sync', description: 'Batch push of offline operations and incremental pull' },
    { name: 'Records', description: 'Read records; single-operation create/update/delete' },
    { name: 'Audit', description: 'Operation history, conflict log, record versions' },
  ],
  components: {
    securitySchemes: {
      apiKey: { type: 'http', scheme: 'bearer', description: 'API key from POST /clients (starts with sg_)' },
      adminToken: { type: 'apiKey', in: 'header', name: 'X-Admin-Token', description: 'Only when the server sets ADMIN_TOKEN' },
    },
    schemas: {
      Strategy: { type: 'string', enum: ['FIELD_MERGE_LWW', 'FIELD_PRIORITY', 'REJECT'], default: 'FIELD_MERGE_LWW' },
      Outcome: { type: 'string', enum: ['applied', 'merged', 'conflict_resolved', 'rejected', 'duplicate', 'invalid'] },
      RecordData: {
        type: 'object',
        description: 'Flat object: up to 50 fields, values string/number/boolean/null. No nesting.',
        additionalProperties: { nullable: true, oneOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }] },
        example: { title: 'Buy milk', status: 'open', priority: 2, assignee: null },
      },
      Record: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          collection: { type: 'string', example: 'tasks' },
          data: ref('RecordData'),
          version: { type: 'integer', example: 3 },
          deleted: { type: 'boolean' },
          changeSeq: { type: 'integer', example: 57 },
          createdByClientId: { type: 'string', format: 'uuid', nullable: true },
          updatedByClientId: { type: 'string', format: 'uuid', nullable: true },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      Operation: {
        type: 'object',
        required: ['operationId', 'type'],
        description:
          'create: collection + data (recordId optional, client may generate it). ' +
          'update: recordId + baseVersion + data (only changed fields). delete: recordId + baseVersion.',
        properties: {
          operationId: { type: 'string', minLength: 8, maxLength: 64, description: 'Unique per client; makes retries safe' },
          type: { type: 'string', enum: ['create', 'update', 'delete'] },
          recordId: { type: 'string', format: 'uuid' },
          collection: { type: 'string', pattern: '^[a-z][a-z0-9_-]*$' },
          baseVersion: { type: 'integer', minimum: 0, description: 'Version the client last saw' },
          data: ref('RecordData'),
          strategy: ref('Strategy'),
        },
        example: {
          operationId: 'phone-b-0001',
          type: 'update',
          recordId: '6f1c2a8e-0b7d-4c3e-9a51-2d1f0e9b7c44',
          baseVersion: 1,
          data: { title: 'Buy oat milk', priority: 5 },
        },
      },
      FieldDecision: {
        type: 'object',
        properties: {
          field: { type: 'string', description: '"_deleted" reports a delete decision' },
          base: {},
          server: {},
          incoming: {},
          result: {},
          winner: { type: 'string', enum: ['incoming', 'server', 'merged', 'same'] },
          reason: { type: 'string' },
        },
      },
      ConflictInfo: {
        type: 'object',
        nullable: true,
        properties: {
          conflictId: { type: 'string', format: 'uuid' },
          strategy: ref('Strategy'),
          baseVersion: { type: 'integer' },
          serverVersion: { type: 'integer' },
          fieldDecisions: { type: 'array', items: ref('FieldDecision') },
        },
      },
      OperationResult: {
        type: 'object',
        properties: {
          operationId: { type: 'string' },
          outcome: ref('Outcome'),
          originalOutcome: { allOf: [ref('Outcome')], description: 'Only on duplicate' },
          recordId: { type: 'string', format: 'uuid', nullable: true },
          version: { type: 'integer', nullable: true },
          record: { allOf: [ref('Record')], nullable: true },
          conflict: ref('ConflictInfo'),
          error: {
            type: 'object',
            nullable: true,
            properties: {
              code: { type: 'string', enum: ['NOT_FOUND', 'VERSION_AHEAD', 'RECORD_DELETED', 'COLLECTION_MISMATCH'] },
              message: { type: 'string' },
            },
          },
        },
      },
      Conflict: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          recordId: { type: 'string', format: 'uuid' },
          clientId: { type: 'string', format: 'uuid' },
          clientName: { type: 'string' },
          operationId: { type: 'string' },
          strategy: ref('Strategy'),
          baseVersion: { type: 'integer' },
          serverVersion: { type: 'integer' },
          resultVersion: { type: 'integer', nullable: true },
          baseData: { allOf: [ref('RecordData')], nullable: true },
          serverData: ref('RecordData'),
          incomingData: { allOf: [ref('RecordData')], nullable: true },
          resultData: { allOf: [ref('RecordData')], nullable: true },
          fieldDecisions: { type: 'array', items: ref('FieldDecision') },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      AuditItem: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          clientId: { type: 'string', format: 'uuid' },
          clientName: { type: 'string' },
          operationId: { type: 'string' },
          recordId: { type: 'string', format: 'uuid', nullable: true },
          type: { type: 'string', enum: ['create', 'update', 'delete'] },
          baseVersion: { type: 'integer', nullable: true },
          resultVersion: { type: 'integer', nullable: true },
          strategy: { allOf: [ref('Strategy')], nullable: true },
          outcome: ref('Outcome'),
          conflictId: { type: 'string', format: 'uuid', nullable: true },
          payload: { allOf: [ref('RecordData')], nullable: true },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      Error: {
        type: 'object',
        properties: {
          success: { type: 'boolean', example: false },
          error: {
            type: 'object',
            properties: {
              code: { type: 'string', example: 'VALIDATION_FAILED' },
              message: { type: 'string' },
              details: {},
            },
          },
        },
      },
    },
  },
  security: [{ apiKey: [] }],
  paths: {
    '/health': {
      get: {
        tags: ['Health'],
        summary: 'Liveness and database check',
        security: [],
        responses: {
          200: ok('Healthy', { type: 'object', properties: { status: { type: 'string' }, db: { type: 'string' }, time: { type: 'string' } } }),
          503: { description: 'Database unreachable' },
        },
      },
    },
    '/clients': {
      post: {
        tags: ['Clients'],
        summary: 'Register a client (device) and get its API key',
        description: 'The apiKey is returned only once; the server stores a SHA-256 hash.',
        security: [{}, { adminToken: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['name'],
                properties: {
                  name: { type: 'string', minLength: 1, maxLength: 100, example: 'Laptop A' },
                  priority: { type: 'integer', minimum: 0, maximum: 1000, default: 0, example: 10 },
                },
              },
            },
          },
        },
        responses: {
          201: ok('Registered', {
            type: 'object',
            properties: {
              clientId: { type: 'string', format: 'uuid' },
              name: { type: 'string' },
              priority: { type: 'integer' },
              apiKey: { type: 'string', example: 'sg_...' },
              createdAt: { type: 'string', format: 'date-time' },
            },
          }),
          ...common400,
          401: err('ADMIN_TOKEN is set and X-Admin-Token is missing or wrong'),
        },
      },
    },
    '/clients/me': {
      get: {
        tags: ['Clients'],
        summary: "This client's sync state",
        responses: {
          200: ok('Sync state', {
            type: 'object',
            properties: {
              clientId: { type: 'string', format: 'uuid' },
              name: { type: 'string' },
              priority: { type: 'integer' },
              lastPullCursor: { type: 'integer' },
              lastPullAt: { type: 'string', format: 'date-time', nullable: true },
              lastPushAt: { type: 'string', format: 'date-time', nullable: true },
              serverCursor: { type: 'integer' },
              changesBehind: { type: 'integer' },
            },
          }),
          ...common401,
        },
      },
    },
    '/sync/push': {
      post: {
        tags: ['Sync'],
        summary: 'Push a batch of (offline) operations',
        description:
          'Operations run in array order, each in its own transaction. Conflicts are reported per operation ' +
          '(outcome merged / conflict_resolved / rejected), never as an HTTP error. A repeated operationId returns the stored result as duplicate.',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['operations'],
                properties: {
                  operations: { type: 'array', minItems: 1, maxItems: 100, items: ref('Operation') },
                  strategy: ref('Strategy'),
                },
              },
            },
          },
        },
        responses: {
          200: ok('Per-operation results', {
            type: 'object',
            properties: {
              results: { type: 'array', items: ref('OperationResult') },
              serverCursor: { type: 'integer' },
            },
          }),
          ...common400,
          ...common401,
        },
      },
    },
    '/sync/pull': {
      get: {
        tags: ['Sync'],
        summary: 'Everything that changed since the last sync point',
        description:
          'Without `since`, uses the cursor stored for this client (0 for a new client = full dataset). ' +
          'Returns the latest state of each changed record, including tombstones. Page with nextCursor while hasMore.',
        parameters: [
          q('since', { type: 'integer', minimum: 0 }),
          q('limit', { type: 'integer', minimum: 1, maximum: 500, default: 100 }),
          q('collection', { type: 'string' }, 'Filtered pulls do not advance the stored cursor'),
        ],
        responses: {
          200: ok('Changes', {
            type: 'object',
            properties: {
              changes: { type: 'array', items: ref('Record') },
              nextCursor: { type: 'integer' },
              hasMore: { type: 'boolean' },
              serverCursor: { type: 'integer' },
            },
          }),
          ...common400,
          ...common401,
        },
      },
    },
    '/records': {
      get: {
        tags: ['Records'],
        summary: 'List current records',
        parameters: [
          q('collection', { type: 'string' }),
          q('includeDeleted', { type: 'string', enum: ['true', 'false'], default: 'false' }),
          q('limit', { type: 'integer', minimum: 1, maximum: 500, default: 100 }),
          q('offset', { type: 'integer', minimum: 0, default: 0 }),
        ],
        responses: {
          200: ok('Records', { type: 'object', properties: { items: { type: 'array', items: ref('Record') }, total: { type: 'integer' } } }),
          ...common400,
          ...common401,
        },
      },
      post: {
        tags: ['Records'],
        summary: 'Create a record (single operation)',
        parameters: [idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['collection', 'data'],
                properties: {
                  id: { type: 'string', format: 'uuid' },
                  collection: { type: 'string', example: 'tasks' },
                  data: ref('RecordData'),
                  strategy: ref('Strategy'),
                },
              },
            },
          },
        },
        responses: {
          201: ok('Created', ref('OperationResult')),
          200: ok('Id already existed: resolved as a conflict, or a duplicate', ref('OperationResult')),
          ...common400,
          ...common401,
          409: err('Rejected (REJECT strategy)'),
        },
      },
    },
    '/records/{id}': {
      get: {
        tags: ['Records'],
        summary: 'Get one record (tombstones included)',
        parameters: [uuidParam],
        responses: { 200: ok('Record', ref('Record')), ...common401, 404: err('Unknown id') },
      },
      put: {
        tags: ['Records'],
        summary: 'Update a record (patch, single operation)',
        parameters: [uuidParam, idempotencyHeader],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['baseVersion', 'data'],
                properties: {
                  baseVersion: { type: 'integer', minimum: 1, example: 1 },
                  data: ref('RecordData'),
                  strategy: ref('Strategy'),
                },
              },
            },
          },
        },
        responses: {
          200: ok('applied, merged, conflict_resolved or duplicate', ref('OperationResult')),
          400: err('Validation failed, VERSION_AHEAD or RECORD_DELETED'),
          ...common401,
          404: err('Unknown id'),
          409: err('Rejected (REJECT strategy); OperationResult in error.details'),
        },
      },
      delete: {
        tags: ['Records'],
        summary: 'Delete a record (tombstone, single operation)',
        parameters: [
          uuidParam,
          { name: 'baseVersion', in: 'query', required: true, schema: { type: 'integer', minimum: 1 } },
          strategyQuery,
          idempotencyHeader,
        ],
        responses: {
          200: ok('Deleted (or already deleted)', ref('OperationResult')),
          ...common400,
          ...common401,
          404: err('Unknown id'),
          409: err('Rejected (REJECT strategy)'),
        },
      },
    },
    '/records/{id}/history': {
      get: {
        tags: ['Audit'],
        summary: 'Every stored version of a record, oldest first',
        parameters: [uuidParam],
        responses: {
          200: ok('Versions', {
            type: 'object',
            properties: {
              recordId: { type: 'string', format: 'uuid' },
              versions: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    version: { type: 'integer' },
                    data: ref('RecordData'),
                    deleted: { type: 'boolean' },
                    opType: { type: 'string', enum: ['create', 'update', 'delete'] },
                    clientId: { type: 'string', format: 'uuid', nullable: true },
                    operationId: { type: 'string', nullable: true },
                    changeSeq: { type: 'integer' },
                    createdAt: { type: 'string', format: 'date-time' },
                  },
                },
              },
            },
          }),
          ...common401,
          404: err('Unknown id'),
        },
      },
    },
    '/audit': {
      get: {
        tags: ['Audit'],
        summary: 'Every submitted operation and its outcome, newest first',
        parameters: [
          q('recordId', { type: 'string', format: 'uuid' }),
          q('clientId', { type: 'string', format: 'uuid' }),
          q('outcome', ref('Outcome')),
          q('limit', { type: 'integer', minimum: 1, maximum: 200, default: 50 }),
          q('before', { type: 'string', format: 'date-time' }, 'Page backwards: only items created before this time'),
        ],
        responses: {
          200: ok('Operations', { type: 'object', properties: { items: { type: 'array', items: ref('AuditItem') } } }),
          ...common400,
          ...common401,
        },
      },
    },
    '/conflicts': {
      get: {
        tags: ['Audit'],
        summary: 'Conflict outcomes with base/server/incoming/result data, newest first',
        parameters: [
          q('recordId', { type: 'string', format: 'uuid' }),
          q('clientId', { type: 'string', format: 'uuid' }),
          q('limit', { type: 'integer', minimum: 1, maximum: 200, default: 50 }),
        ],
        responses: {
          200: ok('Conflicts', { type: 'object', properties: { items: { type: 'array', items: ref('Conflict') } } }),
          ...common400,
          ...common401,
        },
      },
    },
  },
};
