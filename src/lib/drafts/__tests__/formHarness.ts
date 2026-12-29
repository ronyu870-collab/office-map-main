import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { vi } from 'vitest';
import * as session from '@/src/components/SessionProvider';
import * as api from '../api';
import * as impersonation from '@/src/services/impersonationHeaders';
import { draftIdentity, draftKey } from '../identity';
import { mergeDraft } from '../conflictResolver';
import type { DraftData, DraftDocument, DraftIdentity } from '../types';
import type { DraftAction, FormDraft } from '../registry';

/** Keep the real hook, merge and IndexedDB queue. Replace only the account and
 * HTTP transport. SQL denial, transactional receipts and concurrent writers are
 * tested independently on an isolated PostgreSQL socket. */
export function formHarness() {
  const owner = crypto.randomUUID();
  const remote = new Map<string, DraftDocument>();
  const auth = { user: { id: owner }, session: { user: { id: owner } }, role: 'admin' };
  const account = { status: 'authenticated', session: auth } as unknown as session.AppSessionContextValue;
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  vi.spyOn(session, 'useAppSession').mockReturnValue(account);
  vi.spyOn(impersonation, 'getImpersonationTargetUserId').mockReturnValue(null);
  const actions: { action: DraftAction; input: DraftData }[] = [];
  const request = vi.spyOn(api, 'draftRequest').mockImplementation(async <T>(action: DraftAction, input: DraftData) => {
    actions.push({ action, input });
    const { owner_id, module, draft_id, organization_id } = input as DraftIdentity;
    const identity = { owner_id, module, draft_id, organization_id };
    if (owner_id !== owner) throw Error('wrong owner');
    const key = draftKey(identity);
    const previous = remote.get(key);
    if (action === 'submission-status') return { submitted: false, receipt: null } as T;
    if (action === 'get') return { draft: previous ?? null } as T;
    if (action === 'center') return { drafts: [...remote.values()].filter(item =>
      (!module || item.module === module) && item.status === input.status && (!input.conflicts || item.conflict_count > 0))
      .map(item => ({ id: item.id, owner_id: item.owner_id, organization_id: item.organization_id, module: item.module,
        version: item.version, draft_id: item.draft_id, conflict_count: item.conflict_count, status: item.status, updated_at: item.updated_at })) } as T;
    if (action === 'list') return { drafts: [...remote.values()].filter(item =>
      item.module === module && item.status === input.status) } as T;
    if (action === 'versions') return { versions: [] } as T;
    if (!['archive', 'restart', 'save'].includes(action)) throw Error('unexpected operation ' + action);
    const now = new Date().toISOString();
    const id = previous?.id ?? crypto.randomUUID();
    const status = action === 'archive' ? 'archived' : 'active';
    const data = mergeDraft(action === 'restart' ? {} : previous?.data ?? {}, (input.patch ?? {}) as DraftData);
    const version = (previous?.version ?? 0) + 1;
    const draft: DraftDocument = { ...identity, id, status, version, updated_at: now, conflict_count: 0, data,
      files: [], conflicts: [] };
    remote.set(key, draft);
    return { draft, status, version, previous_version: version - 1, operation_id: input.operation_id,
      id, saved_at: now } as T;
  });
  return {
    owner, actions, remote, request, account,
    seed(form: FormDraft, value: object, organization?: string) {
      const identity = draftIdentity(owner, form.module, form.draftId, organization);
      const record: DraftDocument = { ...identity, id: crypto.randomUUID(), version: 1, status: 'active',
        data: { form: value }, updated_at: new Date().toISOString(), files: [], conflicts: [], conflict_count: 0 };
      remote.set(draftKey(identity), record);
      return record;
    },
    saved: () => [...remote.values()],
    first: () => [...remote.values()][0],
    restore: () => { vi.restoreAllMocks(); vi.unstubAllGlobals(); },
  };
}
