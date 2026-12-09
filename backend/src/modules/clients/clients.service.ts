import { AppDataSource } from '../../config/data-source';
import { Client } from '../../entities/client.entity';
import { apiKeyPrefix, generateApiKey, hashApiKey, looksLikeApiKey } from './api-key';
import { RegisterClientInput } from './clients.dto';

export interface RegisteredClient {
  clientId: string;
  name: string;
  priority: number;
  apiKey: string;
  createdAt: Date;
}

export interface ClientSyncState {
  clientId: string;
  name: string;
  priority: number;
  lastPullCursor: number;
  lastPullAt: Date | null;
  lastPushAt: Date | null;
  serverCursor: number;
  changesBehind: number;
}

const repo = () => AppDataSource.getRepository(Client);

/** Client registration, API-key authentication and per-client sync state. */
export const clientsService = {
  async register(input: RegisterClientInput): Promise<RegisteredClient> {
    const apiKey = generateApiKey();
    const client = await repo().save(
      repo().create({
        name: input.name,
        priority: input.priority,
        apiKeyHash: hashApiKey(apiKey),
        apiKeyPrefix: apiKeyPrefix(apiKey),
      }),
    );
    return {
      clientId: client.id,
      name: client.name,
      priority: client.priority,
      apiKey,
      createdAt: client.createdAt,
    };
  },

  async findByApiKey(apiKey: string): Promise<Client | null> {
    if (!looksLikeApiKey(apiKey)) return null;
    return repo().findOne({ where: { apiKeyHash: hashApiKey(apiKey) } });
  },

  async getSyncState(client: Client): Promise<ClientSyncState> {
    // Re-read so cursor/timestamps reflect writes made earlier in this request flow.
    const fresh = (await repo().findOneByOrFail({ id: client.id })) as Client;
    const [row] = await AppDataSource.query(
      `SELECT COALESCE(MAX(change_seq), 0) AS server_cursor,
              COUNT(*) FILTER (WHERE change_seq > $1) AS behind
         FROM records`,
      [fresh.lastPullCursor],
    );
    return {
      clientId: fresh.id,
      name: fresh.name,
      priority: fresh.priority,
      lastPullCursor: fresh.lastPullCursor,
      lastPullAt: fresh.lastPullAt,
      lastPushAt: fresh.lastPushAt,
      serverCursor: Number(row.server_cursor),
      changesBehind: Number(row.behind),
    };
  },
};
