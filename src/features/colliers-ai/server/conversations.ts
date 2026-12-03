import 'server-only';
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { isTextUIPart, type UIMessage } from 'ai';
import { z } from 'zod';
import type { VerifiedQueryIdentity } from '@/src/lib/business-core';
import { ColliersError } from './errors';
import type { BusinessState } from './memory';
import type { ToolReceipt } from './tools';

export type ConversationSummary = { id: string; createdAt: string; title?: string };
export type Conversation = ConversationSummary & {
  actorId: string; effectiveUserId: string; permissionRevision: string;
};
export type Turn = { user: UIMessage; assistant: UIMessage; businessState?: BusinessState; evidence: ToolReceipt[] };
export type ConversationHistory = { conversation: Conversation; turns: Turn[]; unwrittenFailure?: boolean };
export class UnwrittenTurnConflict extends ColliersError {
  constructor() { super('CONFLICT'); }
}
export const MAX_TURNS = 20;
const MAX_OBJECT = 8 * 1024 * 1024;
const PAGE = 100;
const TITLE_FILE = 'title.json';
const TITLE_TIME = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function firstTurnTitle(user: UIMessage, createdAt: string) {
  const trim = (text: string) => text.replace(/^[\s\p{P}]+|[\s\p{P}]+$/gu, '');
  const text = trim(user.parts.filter(isTextUIPart).map(part => part.text).join(' ').replace(/\s+/g, ' '));
  const characters = Array.from(text);
  if (!characters.length) return TITLE_TIME.format(new Date(createdAt));
  return characters.length > 28 ? trim(characters.slice(0, 27).join('')) + '…' : text;
}

export interface ConversationStore {
  create(permissionRevision: string): Promise<Conversation>;
  list(permissionRevision?: string): Promise<ConversationSummary[]>;
  read(id: string, failedRequestId?: string): Promise<ConversationHistory>;
  append(id: string, index: number, turn: Turn, onUploadStart?: () => void): Promise<void>;
  markUnwrittenFailure(id: string, requestId: string): Promise<void>;
  remove(id: string): Promise<void>;
}

/** Existing service-only private storage, isolated by namespace and authenticated
 * encryption. Immutable per-turn objects give cross-worker compare-and-insert. */
export function privateConversationStore(client: SupabaseClient, actor: VerifiedQueryIdentity, encryptionKey?: Uint8Array): ConversationStore {
  const root = `colliers-ai-v2/${actor.actorId}/${actor.effectiveUserId}`;
  const storage = client.storage.from('pitch-studio-private');
  const key = encryptionKey === undefined ? undefined : createHash('sha256').update('colliers-ai-v2/conversations/1\0').update(encryptionKey).digest();
  const cryptoKey = () => {
    if (!key) throw new ColliersError('SERVICE_UNAVAILABLE');
    return key;
  };
  const path = (id: string) => `${root}/${z.uuid().parse(id)}`;
  async function write(pathname: string, value: unknown, onUploadStart?: () => void) {
    const plain = JSON.stringify(value);
    if (Buffer.byteLength(plain) > MAX_OBJECT) throw new ColliersError('LIMIT_REACHED');
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', cryptoKey(), nonce);
    cipher.setAAD(Buffer.from(pathname));
    const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    const sealed = Buffer.concat([nonce, cipher.getAuthTag(), body]);
    onUploadStart?.();
    const { error } = await storage.upload(pathname, sealed, { contentType: 'application/json', upsert: false });
    if (error) {
      if (['409', 'Duplicate', 'ResourceAlreadyExists'].some(value => value === String(error.statusCode) || value === String(error.status))) {
        throw new ColliersError('CONFLICT');
      }
      throw new ColliersError('SERVICE_UNAVAILABLE');
    }
  }
  async function read<T>(pathname: string) {
    const { data, error } = await storage.download(pathname);
    if (error || !data || data.size > MAX_OBJECT + 28 || data.size < 29) throw new ColliersError('SERVICE_UNAVAILABLE');
    const value = Buffer.from(await data.arrayBuffer());
    const dec = createDecipheriv('aes-256-gcm', cryptoKey(), value.subarray(0, 12));
    dec.setAAD(Buffer.from(pathname));
    dec.setAuthTag(value.subarray(12, 28));
    return JSON.parse(Buffer.concat([dec.update(value.subarray(28)), dec.final()]).toString('utf8')) as T;
  }
  async function list(prefix: string) {
    const entries = [];
    for (let offset = 0; ; offset += PAGE) {
      const { data, error } = await storage.list(prefix, { limit: PAGE, offset, sortBy: { column: 'name', order: 'asc' } });
      if (error || !data) throw new ColliersError('SERVICE_UNAVAILABLE');
      entries.push(...data);
      if (data.length < PAGE) return entries;
    }
  }
  const turnName = (index: number) => `turn-${String(index).padStart(2, '0')}.json`;
  const unwrittenName = (requestId: string) => `unwritten-${z.uuid().parse(requestId)}.json`;
  const turnFiles = (entries: Awaited<ReturnType<typeof list>>) => entries.filter(entry => /^turn-\d{2}\.json$/.test(entry.name));
  const readOwnedHeader = async (id: string) => {
    const conversation = await read<Conversation>(path(id) + '/conversation.json');
    if (conversation.id !== id || conversation.actorId !== actor.actorId || conversation.effectiveUserId !== actor.effectiveUserId) {
      throw new ColliersError('NOT_FOUND');
    }
    return conversation;
  };
  const readHeader = (id: string, entries: Awaited<ReturnType<typeof list>>) => {
    if (entries.some(entry => entry.name === 'deleted.json') || !entries.some(entry => entry.name === 'conversation.json')) {
      throw new ColliersError('NOT_FOUND');
    }
    return readOwnedHeader(id);
  };
  async function readTitle(prefix: string, entries: Awaited<ReturnType<typeof list>>, createdAt: string, firstTurn?: Turn) {
    if (!entries.some(entry => entry.name === turnName(0))) return;
    if (entries.some(entry => entry.name === TITLE_FILE)) {
      // The title is a cache. A missing or unusable cache cannot mask a saved turn.
      const cached = await read<{ title: string }>(`${prefix}/${TITLE_FILE}`).catch(() => undefined);
      if (typeof cached?.title === 'string' && cached.title.trim()) return cached.title;
    }
    const turn = firstTurn ?? await read<Turn>(`${prefix}/${turnName(0)}`);
    return firstTurnTitle(turn.user, createdAt);
  }
  const removeFiles = async (paths: string[]) => {
    if (!paths.length) return;
    const { error } = await storage.remove(paths);
    if (error) throw new ColliersError('SERVICE_UNAVAILABLE');
  };
  return {
    async create(permissionRevision) {
      const conversation = { id: randomUUID(), createdAt: new Date().toISOString(),
        actorId: actor.actorId, effectiveUserId: actor.effectiveUserId, permissionRevision };
      await write(path(conversation.id) + '/conversation.json', conversation);
      return conversation;
    },
    async list(permissionRevision) {
      const items = await list(root);
      const conversations: ConversationSummary[] = [];
      const ids = items.flatMap(item => z.uuid().safeParse(item.name).success ? [item.name] : []);
      for (let offset = 0; offset < ids.length; offset += 10) {
        const page = await Promise.all(ids.slice(offset, offset + 10).map(async id => {
          try {
            const prefix = path(id);
            const entries = await list(prefix);
            const { createdAt, permissionRevision: revision } = await readHeader(id, entries);
            if (permissionRevision !== undefined && revision !== permissionRevision) return null;
            const title = await readTitle(prefix, entries, createdAt).catch(() => undefined);
            return { id, createdAt, title };
          }
          catch (error) { if (error instanceof ColliersError && error.code === 'NOT_FOUND') return null; throw error; }
        }));
        conversations.push(...page.filter(conversation => conversation !== null));
      }
      return conversations.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
    },
    async read(id, failedRequestId) {
      const entries = await list(path(id));
      const conversation = await readHeader(id, entries);
      const files = turnFiles(entries);
      if (files.some((entry, index) => entry.name !== turnName(index))) throw new ColliersError('SERVICE_UNAVAILABLE');
      const turns = await Promise.all(files.map(entry => read<Turn>(path(id) + '/' + entry.name)));
      const title = await readTitle(path(id), entries, conversation.createdAt, turns[0]);
      if ((await list(path(id))).some(entry => entry.name === 'deleted.json')) throw new ColliersError('NOT_FOUND');
      return { conversation: { ...conversation, title }, turns, ...(failedRequestId ? { unwrittenFailure: entries.some(entry => entry.name === unwrittenName(failedRequestId)) } : {}) };
    },
    async append(id, index, turn, onUploadStart) {
      const prefix = path(id);
      const entries = await list(prefix);
      const { createdAt } = await readHeader(id, entries);
      if (index !== turnFiles(entries).length || index >= MAX_TURNS) throw new UnwrittenTurnConflict();
      const filename = prefix + '/' + turnName(index);
      try { await write(filename, turn, onUploadStart); }
      catch (error) {
        if (error instanceof ColliersError && error.code === 'CONFLICT') throw new UnwrittenTurnConflict();
        throw error;
      }
      const titlePath = `${prefix}/${TITLE_FILE}`;
      if (index === 0) {
        // Save only after the immutable first turn wins. A cache failure leaves that turn readable.
        await write(titlePath, { title: firstTurnTitle(turn.user, createdAt) }).catch(() => undefined);
      }
      if ((await list(prefix)).some(entry => entry.name === 'deleted.json')) {
        await removeFiles(index === 0 ? [filename, titlePath] : [filename]);
        throw new ColliersError('NOT_FOUND');
      }
    },
    async markUnwrittenFailure(id, requestId) {
      const prefix = path(id);
      // The listing failure itself may be why the turn needs an unwritten marker.
      await readOwnedHeader(id);
      const filename = prefix + '/' + unwrittenName(requestId);
      await write(filename, { requestId });
      if ((await list(prefix)).some(entry => entry.name === 'deleted.json')) await removeFiles([filename]);
    },
    async remove(id) {
      const prefix = path(id);
      const entries = await list(prefix);
      if (!entries.some(entry => entry.name === 'deleted.json')) {
        await readHeader(id, entries);
        try { await write(prefix + '/deleted.json', { deletedAt: new Date().toISOString() }); }
        catch (error) { if (!(error instanceof ColliersError) || error.code !== 'CONFLICT') throw error; }
      }
      await removeFiles((await list(prefix)).filter(entry => entry.name !== 'deleted.json').map(entry => prefix + '/' + entry.name));
    },
  };
}
