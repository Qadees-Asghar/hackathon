import { Request, Response, Router } from 'express';
import { asyncHandler } from '../../common/utils/async-handler';
import { AppDataSource } from '../../config/data-source';

const router = Router();

/**
 * GET /api/health - liveness plus a database round-trip. Returns 503 when the
 * database is unreachable so a host's health check can restart the service.
 */
router.get(
  '/',
  asyncHandler(async (_req: Request, res: Response) => {
    let db: 'ok' | 'down' = 'down';
    try {
      if (AppDataSource.isInitialized) {
        await AppDataSource.query('SELECT 1');
        db = 'ok';
      }
    } catch {
      db = 'down';
    }
    const ok = db === 'ok';
    res.status(ok ? 200 : 503).json({
      success: ok,
      data: { status: ok ? 'ok' : 'degraded', db, time: new Date().toISOString() },
    });
  }),
);

export const healthRoutes = router;
