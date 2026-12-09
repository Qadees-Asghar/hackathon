import { z } from 'zod';
import { OUTCOMES } from '../../config/constants';

const limit = z.coerce.number().int().min(1).max(200).default(50);

export const auditQuerySchema = z.object({
  query: z.object({
    recordId: z.uuid().optional(),
    clientId: z.uuid().optional(),
    outcome: z.enum(OUTCOMES).optional(),
    limit,
    before: z.iso.datetime({ offset: true }).optional(),
  }),
});
export type AuditQuery = z.infer<typeof auditQuerySchema>['query'];

export const conflictsQuerySchema = z.object({
  query: z.object({
    recordId: z.uuid().optional(),
    clientId: z.uuid().optional(),
    limit,
  }),
});
export type ConflictsQuery = z.infer<typeof conflictsQuerySchema>['query'];
