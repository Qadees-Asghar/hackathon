import { Router } from 'express';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import { openApiDocument } from './openapi';

/** GET /api/docs (Swagger UI) and GET /api/docs/openapi.json (raw spec). */
export const docsRoutes = Router();

docsRoutes.get('/openapi.json', (_req, res) => {
  res.json(openApiDocument);
});

// Swagger UI needs inline styles and data: images; relax the CSP for these pages only.
docsRoutes.use(
  helmet.contentSecurityPolicy({
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:'],
    },
  }),
);
docsRoutes.use('/', swaggerUi.serve, swaggerUi.setup(openApiDocument, { customSiteTitle: 'SyncGuard API' }));
