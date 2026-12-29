import type { DraftAction, DraftModule } from './registry';

export type DraftData = Record<string, unknown>;
export type DraftStatus = 'active' | 'archived' | 'discarded' | 'submitted';
export type DraftScope = Readonly<{ owner_id: string; organization_id: string; module: DraftModule }>;
export type DraftIdentity = DraftScope & Readonly<{ draft_id: string }>;
export type DraftSummary = DraftIdentity & {
  id: string; status: DraftStatus; version: number; updated_at: string; conflict_count: number;
};
export type DraftVersion = {
  version: number; status: DraftStatus; reason: string; created_at: string; actor_id: string; data: DraftData | null;
};
export type DraftConflict = {
  id: string; path: string[]; base_version: number; cloud_version: number;
  local_value: unknown; cloud_value: unknown; cloud_present: boolean; created_at: string;
};
export type DraftResolution = { resolution: 'local' | 'cloud' } | { resolution: 'merged'; value: unknown };
export type DraftFile = { file_id: string; name: string; media_type: string; object_path: string; size: number };
export type DraftDocument = DraftSummary & { data: DraftData; conflicts: DraftConflict[]; files: DraftFile[] };
export type DraftSave = DraftIdentity & { operation_id: string; expected_version: number; patch: DraftData };
export type DraftReceipt = {
  id: string; operation_id: string; version: number; saved_at: string; status: DraftStatus; previous_version?: number; replayed?: boolean;
};
export type DraftWriteResult = DraftReceipt & { draft: DraftDocument };
export type DraftRequestOptions = { signal?: AbortSignal; keepalive?: boolean; actorId?: string };
export type DraftRequest = <T>(action: DraftAction, input: DraftData, options?: DraftRequestOptions) => Promise<T>;

/** Only content and stable identifiers are durable. No transport or session objects. */
export type DraftOperation = {
  operation_id: string; expected_version: number; patch: DraftData; tab: string;
  createdAt: number; editedAt: number; attempts: number; retryAt: number;
  restart?: boolean;
  /** The server explicitly rejected the entire request. Never set on timeouts. */
  oversized?: boolean;
  /** The first keystroke arrived before we had any local or remote baseline. */
  begin?: boolean;
  lease?: { owner: string; until: number };
};
export type DraftRecord = {
  key: string; identity: DraftIdentity; cloud: DraftDocument | null; queue: DraftOperation[];
  /** Only pointers travel with ordinary edits. Large recovery copies stay on this device. */
  oversizedCopies?: string[];
  archive?: { operation_id: string; version: number; id: string };
  updatedAt: number; receipt?: DraftReceipt; command?: { id: string; until: number };
};
export type DraftSyncPhase = 'idle' | 'writing' | 'local' | 'offline' | 'syncing' | 'saved'
  | 'conflict' | 'retrying' | 'quota' | 'storage-error' | 'blocked' | 'archived';
export type DraftSyncState = {
  phase: DraftSyncPhase; data: DraftData; cloud: DraftDocument | null; pending: number;
  savedAt?: string; error?: string; ready: boolean; checkedEmpty?: boolean; oversizedCount?: number;
};
