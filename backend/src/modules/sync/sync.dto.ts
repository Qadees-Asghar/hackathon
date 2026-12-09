import { z } from 'zod';
import { STRATEGIES } from '../../config/constants';
import { env } from '../../config/env';

/** Field names allowed inside `data`. */
const FIELD_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const MAX_FIELDS = 50;

const fieldValue = z.union([z.string().max(10_000), z.number(), z.boolean(), z.null()]);

/** Flat field map: scalar values only, so conflicts can be resolved per field. */
export const recordDataSchema = z
  .record(z.string().regex(FIELD_NAME, 'invalid field name'), fieldValue)
  .refine((d) => Object.keys(d).length <= MAX_FIELDS, `at most ${MAX_FIELDS} fields`);

export const collectionSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z][a-z0-9_-]*$/, 'lowercase letters, digits, _ and - only');

export const operationIdSchema = z.string().min(8).max(64);
export const strategySchema = z.enum(STRATEGIES);

const createOp = z.object({
  operationId: operationIdSchema,
  type: z.literal('create'),
  recordId: z.uuid().optional(),
  collection: collectionSchema,
  baseVersion: z.literal(0).optional(),
  data: recordDataSchema,
  strategy: strategySchema.optional(),
});

const updateOp = z.object({
  operationId: operationIdSchema,
  type: z.literal('update'),
  recordId: z.uuid(),
  baseVersion: z.number().int().min(1),
  data: recordDataSchema.refine((d) => Object.keys(d).length > 0, 'update needs at least one field'),
  strategy: strategySchema.optional(),
});

const deleteOp = z.object({
  operationId: operationIdSchema,
  type: z.literal('delete'),
  recordId: z.uuid(),
  baseVersion: z.number().int().min(1),
  strategy: strategySchema.optional(),
});

export const operationSchema = z.discriminatedUnion('type', [createOp, updateOp, deleteOp]);
export type OperationInput = z.infer<typeof operationSchema>;

export const pushSchema = z.object({
  body: z.object({
    operations: z.array(operationSchema).min(1).max(env.MAX_OPERATIONS_PER_PUSH),
    strategy: strategySchema.optional(),
  }),
});
export type PushInput = z.infer<typeof pushSchema>['body'];

export const pullSchema = z.object({
  query: z.object({
    since: z.coerce.number().int().min(0).optional(),
    limit: z.coerce.number().int().min(1).max(env.MAX_PULL_LIMIT).default(100),
    collection: collectionSchema.optional(),
  }),
});
export type PullQuery = z.infer<typeof pullSchema>['query'];
