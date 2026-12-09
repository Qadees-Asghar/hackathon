import 'reflect-metadata';
import http from 'http';
import { createApp } from './app';
import { AppDataSource } from './config/data-source';
import { env } from './config/env';

async function bootstrap(): Promise<void> {
  await AppDataSource.initialize();
  // eslint-disable-next-line no-console
  console.log('Database connected');

  const server = http.createServer(createApp());
  server.listen(env.PORT, () => {
    // eslint-disable-next-line no-console
    console.log(`SyncGuard listening on http://localhost:${env.PORT}`);
  });

  const shutdown = async (signal: string): Promise<void> => {
    // eslint-disable-next-line no-console
    console.log(`${signal} received, shutting down`);
    server.close();
    await AppDataSource.destroy();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

bootstrap().catch((err) => {
  // eslint-disable-next-line no-console
  console.error('Failed to start server:', err);
  process.exit(1);
});
