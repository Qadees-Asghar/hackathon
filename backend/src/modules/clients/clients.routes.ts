import { NextFunction, Request, Response, Router } from 'express';
import { UnauthorizedError } from '../../common/errors/app-error';
import { sendSuccess } from '../../common/utils/api-response';
import { asyncHandler } from '../../common/utils/async-handler';
import { env } from '../../config/env';
import { clientAuth } from '../../middlewares/client-auth';
import { validate } from '../../middlewares/validate';
import { safeEqual } from './api-key';
import { RegisterClientInput, registerClientSchema } from './clients.dto';
import { clientsService } from './clients.service';

const router = Router();

/** When ADMIN_TOKEN is configured, registration requires a matching X-Admin-Token. */
function requireAdminToken(req: Request, _res: Response, next: NextFunction): void {
  if (!env.ADMIN_TOKEN) return next();
  const given = req.header('x-admin-token') ?? '';
  if (!safeEqual(given, env.ADMIN_TOKEN)) return next(new UnauthorizedError('Invalid admin token'));
  next();
}

router.post(
  '/',
  requireAdminToken,
  validate(registerClientSchema),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await clientsService.register(req.body as RegisterClientInput), 201);
  }),
);

router.get(
  '/me',
  clientAuth,
  asyncHandler(async (req, res) => {
    sendSuccess(res, await clientsService.getSyncState(req.client!));
  }),
);

export const clientsRoutes = router;
