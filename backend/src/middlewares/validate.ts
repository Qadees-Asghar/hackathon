import { NextFunction, Request, Response } from 'express';
import { ZodType } from 'zod';

type Schema = ZodType;

/**
 * Validates `{ body, query, params }` against a Zod schema and replaces them
 * with the parsed values. Unknown keys are stripped. Adapted from
 * vc-vishva/collab-doc-editor.
 */
export const validate =
  (schema: Schema) =>
  async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      const parsed = (await schema.parseAsync({
        body: req.body,
        query: req.query,
        params: req.params,
      })) as { body?: unknown; query?: Record<string, unknown>; params?: Record<string, string> };
      if (parsed.body !== undefined) req.body = parsed.body;
      if (parsed.query !== undefined) {
        for (const key of Object.keys(req.query)) delete req.query[key];
        Object.assign(req.query, parsed.query);
      }
      if (parsed.params !== undefined) Object.assign(req.params, parsed.params);
      next();
    } catch (err) {
      next(err);
    }
  };
