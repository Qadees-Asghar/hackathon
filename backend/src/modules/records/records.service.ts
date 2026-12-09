import { NotFoundError } from '../../common/errors/app-error';
import { AppDataSource } from '../../config/data-source';
import { SyncRecord } from '../../entities/record.entity';
import { RecordDto, toRecordDto } from '../sync/record-dto';
import { ListRecordsQuery } from './records.dto';

const repo = () => AppDataSource.getRepository(SyncRecord);

/** Read-only record queries. All writes go through syncService. */
export const recordsService = {
  async list(q: ListRecordsQuery): Promise<{ items: RecordDto[]; total: number }> {
    const qb = repo().createQueryBuilder('r').orderBy('r.change_seq', 'ASC').skip(q.offset).take(q.limit);
    if (q.collection) qb.andWhere('r.collection = :collection', { collection: q.collection });
    if (!q.includeDeleted) qb.andWhere('r.deleted = false');
    const [items, total] = await qb.getManyAndCount();
    return { items: items.map(toRecordDto), total };
  },

  async get(id: string): Promise<RecordDto> {
    const record = await repo().findOne({ where: { id } });
    if (!record) throw new NotFoundError(`Record ${id} does not exist`);
    return toRecordDto(record);
  },
};
