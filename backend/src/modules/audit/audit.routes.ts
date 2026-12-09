import { Router } from 'express';
import { sendSuccess } from '../../common/utils/api-response';
import { asyncHandler } from '../../common/utils/async-handler';
import { clientAuth } from '../../middlewares/client-auth';
import { validate } from '../../middlewares/validate';
import { AuditQuery, auditQuerySchema, ConflictsQuery, conflictsQuerySchema } from './audit.dto';
import { auditService } from './audit.service';

/** GET /api/audit - operation history. */
export const auditRoutes = Router();
auditRoutes.use(clientAuth);
auditRoutes.get(
  '/',
  validate(auditQuerySchema),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await auditService.operations(req.query as unknown as AuditQuery));
  }),
);

/** GET /api/conflicts - conflict outcomes. */
export const conflictsRoutes = Router();
conflictsRoutes.use(clientAuth);
conflictsRoutes.get(
  '/',
  validate(conflictsQuerySchema),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await auditService.conflicts(req.query as unknown as ConflictsQuery));
  }),
);
