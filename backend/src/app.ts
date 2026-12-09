import cors from 'cors';
import express, { Application } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import morgan from 'morgan';
import path from 'path';
import { env } from './config/env';
import { errorHandler, notFoundHandler } from './middlewares/error-handler';
import { apiRouter } from './routes';

/** Builds the Express app. Kept separate from server.ts so tests can mount it. */
export function createApp(): Application {
  const app = express();
  // Behind a host's load balancer, take the client IP from X-Forwarded-For (rate limiting).
  app.set('trust proxy', env.TRUST_PROXY);

  app.use(helmet());
  app.use(cors({ origin: env.CORS_ORIGIN.split(',').map((o) => o.trim()) }));
  app.use(express.json({ limit: env.MAX_JSON_BODY_SIZE }));

  if (env.NODE_ENV !== 'test') {
    app.use(morgan(env.NODE_ENV === 'production' ? 'combined' : 'dev'));
    app.use(
      rateLimit({
        windowMs: env.RATE_LIMIT_WINDOW_MS,
        max: env.RATE_LIMIT_MAX,
        standardHeaders: true,
        legacyHeaders: false,
        message: {
          success: false,
          error: { code: 'RATE_LIMITED', message: 'Too many requests' },
        },
      }),
    );
  }

  // The bare host URL leads to the interactive API docs.
  app.get('/', (_req, res) => res.redirect('/api/docs/'));
  // Two-device demo page (static, no build step).
  app.use('/demo', express.static(path.join(__dirname, '..', 'public', 'demo')));
  app.use('/api', apiRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
