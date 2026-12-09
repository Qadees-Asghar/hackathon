import { RecordData, SyncRecord } from '../../entities/record.entity';

/** Public shape of a record (docs/API_CONTRACT.md section 1.3). */
export interface RecordDto {
  id: string;
  collection: string;
  data: RecordData;
  version: number;
  deleted: boolean;
  changeSeq: number;
  createdByClientId: string | null;
  updatedByClientId: string | null;
  createdAt: string;
  updatedAt: string;
}

export function toRecordDto(r: SyncRecord): RecordDto {
  return {
    id: r.id,
    collection: r.collection,
    data: r.data,
    version: r.version,
    deleted: r.deleted,
    changeSeq: r.changeSeq,
    createdByClientId: r.createdByClientId,
    updatedByClientId: r.updatedByClientId,
    createdAt: new Date(r.createdAt).toISOString(),
    updatedAt: new Date(r.updatedAt).toISOString(),
  };
}
