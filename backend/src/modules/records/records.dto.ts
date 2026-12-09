import { z } from 'zod';
import { collectionSchema, recordDataSchema, strategySchema } from '../sync/sync.dto';

const idParam = z.object({ id: z.uuid() });

export const listRecordsSchema = z.object({
  query: z.object({
    collection: collectionSchema.optional(),
    includeDeleted: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    limit: z.coerce.number().int().min(1).max(500).default(100),
    offset: z.coerce.number().int().min(0).default(0),
  }),
});
export type ListRecordsQuery = z.infer<typeof listRecordsSchema>['query'];

export const getRecordSchema = z.object({ params: idParam });

export const createRecordSchema = z.object({
  body: z.object({
    id: z.uuid().optional(),
    collection: collectionSchema,
    data: recordDataSchema,
    strategy: strategySchema.optional(),
  }),
});
export type CreateRecordBody = z.infer<typeof createRecordSchema>['body'];

export const updateRecordSchema = z.object({
  params: idParam,
  body: z.object({
    baseVersion: z.number().int().min(1),
    data: recordDataSchema.refine((d) => Object.keys(d).length > 0, 'update needs at least one field'),
    strategy: strategySchema.optional(),
  }),
});
export type UpdateRecordBody = z.infer<typeof updateRecordSchema>['body'];

export const deleteRecordSchema = z.object({
  params: idParam,
  query: z.object({
    baseVersion: z.coerce.number().int().min(1),
    strategy: strategySchema.optional(),
  }),
});
export type DeleteRecordQuery = z.infer<typeof deleteRecordSchema>['query'];

/** Optional `Idempotency-Key` header, used as the operationId. */
export const idempotencyKeySchema = z.string().min(8).max(64);
