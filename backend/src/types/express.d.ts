import type { Client } from '../entities/client.entity';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** Set by the clientAuth middleware for authenticated routes. */
      client?: Client;
    }
  }
}

export {};
