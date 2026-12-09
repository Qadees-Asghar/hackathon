import { randomUUID } from 'crypto';
import { Request, Response, Router } from 'express';
import { AppError, ConflictError, NotFoundError } from '../../common/errors/app-error';
import { sendSuccess } from '../../common/utils/api-response';
import { asyncHandler } from '../../common/utils/async-handler';
import { clientAuth } from '../../middlewares/client-auth';
import { validate } from '../../middlewares/validate';
import { auditService } from '../audit/audit.service';
import { OperationInput } from '../sync/sync.dto';
import { OperationResult, syncService } from '../sync/sync.service';
import {
  CreateRecordBody,
  createRecordSchema,
  DeleteRecordQuery,
  deleteRecordSchema,
  getRecordSchema,
  idempotencyKeySchema,
  ListRecordsQuery,
  listRecordsSchema,
  UpdateRecordBody,
  updateRecordSchema,
} from './records.dto';
import { recordsService } from './records.service';

const router = Router();
router.use(clientAuth);

/** Idempotency-Key header becomes the operationId; otherwise one is generated (not retry-safe). */
function operationIdFrom(req: Request): string {
  const header = req.header('idempotency-key');
  if (header === undefined) return `srv-${randomUUID()}`;
  return idempotencyKeySchema.parse(header);
}

/**
 * Single-operation endpoints run the same engine as /sync/push and map the
 * outcome to an HTTP status (docs/API_CONTRACT.md, section 2).
 */
async function runSingle(req: Request, res: Response, op: OperationInput): Promise<void> {
  const result: OperationResult = await syncService.applyOperation(req.client!, op);
  switch (result.outcome) {
    case 'rejected':
      throw new ConflictError('Change rejected: record was modified since baseVersion', result);
    case 'invalid':
      if (result.error?.code === 'NOT_FOUND') throw new NotFoundError(result.error.message);
      throw new AppError(result.error?.message ?? 'Invalid operation', 400, result.error?.code ?? 'INVALID_OPERATION', result);
    default:
      sendSuccess(res, result, op.type === 'create' && result.outcome === 'applied' ? 201 : 200);
  }
}

router.get(
  '/',
  validate(listRecordsSchema),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await recordsService.list(req.query as unknown as ListRecordsQuery));
  }),
);

router.get(
  '/:id',
  validate(getRecordSchema),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await recordsService.get(req.params.id));
  }),
);

router.get(
  '/:id/history',
  validate(getRecordSchema),
  asyncHandler(async (req, res) => {
    const history = await auditService.history(req.params.id);
    if (!history) throw new NotFoundError(`Record ${req.params.id} does not exist`);
    sendSuccess(res, history);
  }),
);

router.post(
  '/',
  validate(createRecordSchema),
  asyncHandler(async (req, res) => {
    const body = req.body as CreateRecordBody;
    await runSingle(req, res, {
      operationId: operationIdFrom(req),
      type: 'create',
      recordId: body.id,
      collection: body.collection,
      data: body.data,
      strategy: body.strategy,
    });
  }),
);

router.put(
  '/:id',
  validate(updateRecordSchema),
  asyncHandler(async (req, res) => {
    const body = req.body as UpdateRecordBody;
    await runSingle(req, res, {
      operationId: operationIdFrom(req),
      type: 'update',
      recordId: req.params.id,
      baseVersion: body.baseVersion,
      data: body.data,
      strategy: body.strategy,
    });
  }),
);

router.delete(
  '/:id',
  validate(deleteRecordSchema),
  asyncHandler(async (req, res) => {
    const q = req.query as unknown as DeleteRecordQuery;
    await runSingle(req, res, {
      operationId: operationIdFrom(req),
      type: 'delete',
      recordId: req.params.id,
      baseVersion: q.baseVersion,
      strategy: q.strategy,
    });
  }),
);

export const recordsRoutes = router;
