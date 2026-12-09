import { Router } from 'express';
import { healthRoutes } from '../modules/health/health.routes';

/**
 * API router. Module routers are mounted here as they are built; see
 * docs/API_CONTRACT.md for the full frozen surface.
 */
export const apiRouter = Router();

apiRouter.use('/health', healthRoutes);
