import { Router } from 'express';
import { docsRoutes } from '../docs/docs.routes';
import { auditRoutes, conflictsRoutes } from '../modules/audit/audit.routes';
import { clientsRoutes } from '../modules/clients/clients.routes';
import { healthRoutes } from '../modules/health/health.routes';
import { recordsRoutes } from '../modules/records/records.routes';
import { syncRoutes } from '../modules/sync/sync.routes';

/** API router. The full surface is specified in docs/API_CONTRACT.md. */
export const apiRouter = Router();

apiRouter.use('/health', healthRoutes);
apiRouter.use('/docs', docsRoutes);
apiRouter.use('/clients', clientsRoutes);
apiRouter.use('/records', recordsRoutes);
apiRouter.use('/sync', syncRoutes);
apiRouter.use('/audit', auditRoutes);
apiRouter.use('/conflicts', conflictsRoutes);
