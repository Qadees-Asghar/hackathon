import { NextFunction, Request, Response } from 'express';
import { z, ZodError } from 'zod';
import { AppError } from '../common/errors/app-error';
import { env } from '../config/env';

interface ErrorBody {
  code: string;
  message: string;
  details?: unknown;
}

function send(res: Response, status: number, error: ErrorBody): void {
  res.status(status).json({ success: false, error });
}

/** 404 for unmatched routes. */
export function notFoundHandler(req: Request, res: Response): void {
  send(res, 404, { code: 'NOT_FOUND', message: `Route not found: ${req.method} ${req.path}` });
}

/**
 * Central error handler. Maps known errors to the documented envelope and
 * hides internals in production. Adapted from vc-vishva/collab-doc-editor.
 */
export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  // Express identifies error handlers by their four-argument signature.
  _next: NextFunction,
): void {
  if (err instanceof ZodError) {
    send(res, 400, {
      code: 'VALIDATION_FAILED',
      message: 'Validation failed',
      details: z.flattenError(err),
    });
    return;
  }

  if (err instanceof AppError) {
    send(res, err.statusCode, {
      code: err.code,
      message: err.message,
      ...(err.details !== undefined ? { details: err.details } : {}),
    });
    return;
  }

  // Body parser errors (malformed JSON, payload too large) carry a status.
  const parserError = err as { type?: string; status?: number };
  if (parserError?.type === 'entity.too.large') {
    send(res, 413, { code: 'PAYLOAD_TOO_LARGE', message: 'Request body too large' });
    return;
  }
  if (parserError?.type === 'entity.parse.failed') {
    send(res, 400, { code: 'MALFORMED_JSON', message: 'Request body is not valid JSON' });
    return;
  }

  // eslint-disable-next-line no-console
  console.error('Unhandled error:', err);
  send(res, 500, {
    code: 'INTERNAL_ERROR',
    message:
      env.NODE_ENV === 'production' || !(err instanceof Error)
        ? 'Internal server error'
        : err.message,
  });
}
