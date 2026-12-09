import { Router } from 'express';
import { sendSuccess } from '../../common/utils/api-response';
import { asyncHandler } from '../../common/utils/async-handler';
import { clientAuth } from '../../middlewares/client-auth';
import { validate } from '../../middlewares/validate';
import { PullQuery, pullSchema, PushInput, pushSchema } from './sync.dto';
import { syncService } from './sync.service';

const router = Router();
router.use(clientAuth);

/** POST /api/sync/push - submit a batch of (possibly offline) operations. */
router.post(
  '/push',
  validate(pushSchema),
  asyncHandler(async (req, res) => {
    const body = req.body as PushInput;
    sendSuccess(res, await syncService.push(req.client!, body.operations, body.strategy));
  }),
);

/** GET /api/sync/pull - everything that changed since the client's last sync point. */
router.get(
  '/pull',
  validate(pullSchema),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await syncService.pull(req.client!, req.query as unknown as PullQuery));
  }),
);

export const syncRoutes = router;
