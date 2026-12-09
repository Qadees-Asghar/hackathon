import { NextFunction, Request, Response } from 'express';
import { UnauthorizedError } from '../common/errors/app-error';
import { clientsService } from '../modules/clients/clients.service';

/**
 * Requires `Authorization: Bearer <api key>` and attaches the client to
 * `req.client`. Every sync and record route goes through this.
 */
export async function clientAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const header = req.header('authorization') ?? '';
    const match = /^Bearer\s+(\S+)$/i.exec(header);
    if (!match) throw new UnauthorizedError();
    const client = await clientsService.findByApiKey(match[1]);
    if (!client) throw new UnauthorizedError();
    req.client = client;
    next();
  } catch (err) {
    next(err);
  }
}
