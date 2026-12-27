import 'server-only';
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import type { SupabaseClient } from '@supabase/supabase-js';
import { isTextUIPart, type UIMessage } from 'ai';
import { z } from 'zod';
import type { VerifiedQueryIdentity } from '@/src/lib/business-core';
import { cleanConversationTitle } from '../conversation-title';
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
export const MAX_TURNS = 40;
const MAX_OBJECT = 8 * 1024 * 1024;
const MAX_UNCOMPRESSED_OBJECT = 32 * 1024 * 1024;
const PAGE = 100;
const TITLE_FILE = 'title.json';
const TITLE_OBJECT = /^title-([0-9a-f-]{36})-(\d{13}-[0-9a-f-]{36})\.json$/;
const indexedSummarySchema = z.strictObject({
  id: z.uuid(), createdAt: z.iso.datetime(), title: z.string().min(1).optional(),
  titleUpdatedAt: z.iso.datetime().optional(), titleVersion: z.string().optional(),
});
const summaryIndexSchema = z.strictObject({
  conversations: z.array(indexedSummarySchema),
  deletedIds: z.array(z.uuid()),
});
type IndexedSummary = z.infer<typeof indexedSummarySchema>;
type ConversationIndex = z.infer<typeof summaryIndexSchema>;
const titlePrefix = (id: string) => `title-${id}-`;

function titleVersions(entries: { name: string }[]) {
  const versions = new Map<string, string>();
  for (const { name } of entries) {
    const match = TITLE_OBJECT.exec(name);
    if (!match) continue;
    const [, id, version] = match;
    if (version > (versions.get(id) ?? '')) versions.set(id, version);
  }
  return versions;
}

function newestSummary(current: IndexedSummary | undefined, updated: IndexedSummary) {
  if (!current) return updated;
  const byTime = (current.titleUpdatedAt ?? '').localeCompare(updated.titleUpdatedAt ?? '');
  return byTime > 0 || (byTime === 0 && (current.titleVersion ?? '') > (updated.titleVersion ?? '')) ? current : updated;
}
const byMostRecent = (a: ConversationSummary, b: ConversationSummary) =>
  b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id);
const indexUpdates = new Map<string, Promise<unknown>>();

function withAccountIndex<T>(root: string, run: () => Promise<T>): Promise<T> {
  const current = (indexUpdates.get(root) ?? Promise.resolve()).catch(() => undefined).then(run);
  indexUpdates.set(root, current);
  return current.finally(() => {
    if (indexUpdates.get(root) === current) indexUpdates.delete(root);
  });
}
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
  list(): Promise<ConversationSummary[]>;
  read(id: string, failedRequestId?: string): Promise<ConversationHistory>;
  append(id: string, index: number, turn: Turn, onUploadStart?: () => void): Promise<string | undefined>;
  markUnwrittenFailure(id: string, requestId: string): Promise<void>;
  rename(id: string, title: string): Promise<ConversationSummary>;
  remove(id: string): Promise<void>;
}

/** Existing service-only private storage, isolated by namespace and authenticated
 * encryption. Immutable per-turn objects give cross-worker compare-and-insert. */
export function privateConversationStore(client: SupabaseClient, actor: VerifiedQueryIdentity, encryptionKey?: Uint8Array, readOnly = false): ConversationStore {
  const root = `colliers-ai-v2/current/${actor.actorId}/${actor.effectiveUserId}`;
  const indexPath = `${root}/index.json`;
  const storage = client.storage.from('pitch-studio-private');
  const key = encryptionKey === undefined ? undefined : createHash('sha256').update('colliers-ai-v2/conversations/1\0').update(encryptionKey).digest();
  const cryptoKey = () => {
    if (!key) throw new ColliersError('SERVICE_UNAVAILABLE');
    return key;
  };
  const path = (id: string) => `${root}/${z.uuid().parse(id)}`;
  const rootDeletionName = (id: string) => `deleted-${id}.json`;
  async function write(pathname: string, value: unknown, onUploadStart?: () => void, upsert = false) {
    if (readOnly) throw new ColliersError('FORBIDDEN');
    const plain = Buffer.from(JSON.stringify(value), 'utf8');
    if (plain.length > MAX_UNCOMPRESSED_OBJECT) throw new ColliersError('LIMIT_REACHED');
    const compressed = gzipSync(plain);
    if (compressed.length > MAX_OBJECT) throw new ColliersError('LIMIT_REACHED');
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', cryptoKey(), nonce);
    cipher.setAAD(Buffer.from(pathname));
    const body = Buffer.concat([cipher.update(compressed), cipher.final()]);
    const sealed = Buffer.concat([nonce, cipher.getAuthTag(), body]);
    onUploadStart?.();
    const { error } = await storage.upload(pathname, sealed, { contentType: 'application/json', upsert });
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
    const plain = Buffer.concat([dec.update(value.subarray(28)), dec.final()]);
    const payload = plain[0] === 0x1f && plain[1] === 0x8b
      ? gunzipSync(plain, { maxOutputLength: MAX_UNCOMPRESSED_OBJECT }) : plain;
    return JSON.parse(payload.toString('utf8')) as T;
  }
  async function list(prefix: string, search?: string) {
    const entries = [];
    for (let offset = 0; ; offset += PAGE) {
      const { data, error } = await storage.list(prefix, { limit: PAGE, offset, sortBy: { column: 'name', order: 'asc' }, search });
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
  async function readOriginalTitle(prefix: string, entries: Awaited<ReturnType<typeof list>>, createdAt: string, firstTurn?: Turn) {
    if (entries.some(entry => entry.name === TITLE_FILE)) {
      // An unusable title cannot mask a saved turn.
      const cached = await read<{ title: string }>(`${prefix}/${TITLE_FILE}`).catch(() => undefined);
      if (typeof cached?.title === 'string' && cached.title.trim()) return cached.title;
    }
    if (!entries.some(entry => entry.name === turnName(0))) return;
    const turn = firstTurn ?? await read<Turn>(`${prefix}/${turnName(0)}`);
    return firstTurnTitle(turn.user, createdAt);
  }
  // The root listing exposes immutable title versions to index readers, including after a lost index write.
  const titlePath = (id: string, version: string) => `${root}/${titlePrefix(id)}${version}.json`;
  const latestVersion = async (id: string) => titleVersions(await list(root, titlePrefix(id))).get(id);
  async function versionedTitle(id: string, version: string) {
    const { title } = await read<{ title: string }>(titlePath(id, version));
    return { title, titleVersion: version, titleUpdatedAt: new Date(Number(version.slice(0, 13))).toISOString() };
  }
  const removeFiles = async (paths: string[]) => {
    if (readOnly) throw new ColliersError('FORBIDDEN');
    if (!paths.length) return;
    const { error } = await storage.remove(paths);
    if (error) throw new ColliersError('SERVICE_UNAVAILABLE');
  };
  async function scanSummaries(ids: string[], versions: Map<string, string>): Promise<ConversationIndex> {
    const conversations: IndexedSummary[] = [];
    const deletedIds: string[] = [];
    for (let offset = 0; offset < ids.length; offset += 10) {
      const page = await Promise.all(ids.slice(offset, offset + 10).map(async id => {
        try {
          const prefix = path(id);
          const entries = await list(prefix);
          if (entries.some(entry => entry.name === 'deleted.json')) {
            deletedIds.push(id);
            return null;
          }
          const { createdAt } = await readHeader(id, entries);
          const version = versions.get(id);
          if (version) return { id, createdAt, ...await versionedTitle(id, version) };
          const title = await readOriginalTitle(prefix, entries, createdAt).catch(() => undefined);
          return { id, createdAt, title };
        }
        catch (error) { if (error instanceof ColliersError && error.code === 'NOT_FOUND') return null; throw error; }
      }));
      conversations.push(...page.filter(conversation => conversation !== null));
    }
    return { conversations, deletedIds };
  }
  const readIndex = () => read<unknown>(indexPath).then(value => summaryIndexSchema.parse(value)).catch(() => undefined);
  async function writeIndex(index: ConversationIndex) {
    try {
      await write(indexPath, index, undefined, true);
    } catch (error) {
      if (!(error instanceof ColliersError) || error.code !== 'CONFLICT') throw error;
      await removeFiles([indexPath]);
      await write(indexPath, index);
    }
  }
  async function reconcileIndex(cached: ConversationIndex | undefined, entries: Awaited<ReturnType<typeof list>>) {
    const names = new Set(entries.map(entry => entry.name));
    const ids = entries.flatMap(({ name }) => z.uuid().safeParse(name).success ? [name] : []);
    const deleted = new Set(cached?.deletedIds);
    for (const { name } of entries) {
      const id = name.match(/^deleted-(.+)\.json$/)?.[1];
      if (id && z.uuid().safeParse(id).success) deleted.add(id);
    }
    const versions = titleVersions(entries);
    const conversations = (cached?.conversations ?? []).filter(item => {
      const latest = versions.get(item.id);
      return names.has(item.id) && !deleted.has(item.id) && (!latest || item.titleVersion === latest);
    });
    const known = new Set(conversations.map(item => item.id));
    const missing = ids.filter(id => !known.has(id) && !deleted.has(id));
    if (cached && !missing.length && conversations.length === cached.conversations.length && deleted.size === cached.deletedIds.length) {
      return { index: cached, changed: false };
    }
    const discovered = await scanSummaries(missing, versions);
    for (const id of discovered.deletedIds) deleted.add(id);
    return { index: { conversations: [...conversations, ...discovered.conversations].sort(byMostRecent), deletedIds: [...deleted] }, changed: true };
  }
  async function updateIndex(id: string, summary?: IndexedSummary) {
    try {
      const cached = await readIndex();
      if (!cached) {
        const { index } = await reconcileIndex(undefined, await list(root));
        await writeIndex(index);
        return;
      }
      const conversations = cached.conversations.filter(item => item.id !== id);
      const deleted = new Set(cached.deletedIds);
      if (!summary || (await list(path(id))).some(entry => entry.name === 'deleted.json')) deleted.add(id);
      else if (!deleted.has(id)) conversations.push(newestSummary(cached.conversations.find(item => item.id === id), summary));
      await writeIndex({ conversations: conversations.sort(byMostRecent), deletedIds: [...deleted] });
    } catch {
      // Invalidate a stale index so the next list can recover from the authoritative objects.
      await removeFiles([indexPath]);
    }
  }
  return {
    async create(permissionRevision) {
      const conversation = { id: randomUUID(), createdAt: new Date().toISOString(),
        actorId: actor.actorId, effectiveUserId: actor.effectiveUserId, permissionRevision };
      await write(path(conversation.id) + '/conversation.json', conversation);
      await withAccountIndex(root, () => updateIndex(conversation.id, { id: conversation.id, createdAt: conversation.createdAt })).catch(() => undefined);
      return conversation;
    },
    list() {
      return withAccountIndex(root, async () => {
        const [cached, entries] = await Promise.all([readIndex(), list(root)]);
        const { index, changed } = await reconcileIndex(cached, entries);
        if (changed && !readOnly) await writeIndex(index).catch(() => undefined);
        return index.conversations.map(({ id, createdAt, title }) => ({ id, createdAt, title }));
      });
    },
    async read(id, failedRequestId) {
      const entries = await list(path(id));
      const conversation = await readHeader(id, entries);
      const files = turnFiles(entries);
      if (files.some((entry, index) => entry.name !== turnName(index))) throw new ColliersError('SERVICE_UNAVAILABLE');
      const [turns, version] = await Promise.all([Promise.all(files.map(entry => read<Turn>(path(id) + '/' + entry.name))), latestVersion(id)]);
      const title = version ? (await versionedTitle(id, version)).title : await readOriginalTitle(path(id), entries, conversation.createdAt, turns[0]);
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
      async function checkDeletion(paths: string[]) {
        const latest = await list(prefix);
        if (latest.some(entry => entry.name === 'deleted.json')) {
          await removeFiles(paths);
          throw new ColliersError('NOT_FOUND');
        }
        return latest;
      }
      if (index !== 0) {
        await checkDeletion([filename]);
        return;
      }
      return withAccountIndex(root, async () => {
        const originalTitlePath = `${prefix}/${TITLE_FILE}`;
        // An automatic title can only fill a missing title object after the first turn wins.
        await write(originalTitlePath, { title: firstTurnTitle(turn.user, createdAt) }).catch(() => undefined);
        const latest = await checkDeletion([filename, originalTitlePath]);
        const version = await latestVersion(id);
        const heading = version ? await versionedTitle(id, version) : { title: await readOriginalTitle(prefix, latest, createdAt, turn) };
        // Bound non-authoritative index cache update so a slow index write never delays turn confirmation.
        // list() automatically reconciles stale indexes from authoritative turn/title objects.
        let indexTimer: ReturnType<typeof setTimeout> | undefined;
        try {
          await Promise.race([
            updateIndex(id, { id, createdAt, ...heading }).catch(() => undefined),
            new Promise<void>(resolve => { indexTimer = setTimeout(resolve, 2500); }),
          ]);
        } finally {
          clearTimeout(indexTimer);
        }
        return heading.title;
      });
    },
    async markUnwrittenFailure(id, requestId) {
      const prefix = path(id);
      // The listing failure itself may be why the turn needs an unwritten marker.
      await readOwnedHeader(id);
      const filename = prefix + '/' + unwrittenName(requestId);
      await write(filename, { requestId });
      if ((await list(prefix)).some(entry => entry.name === 'deleted.json')) await removeFiles([filename]);
    },
    async rename(id, value) {
      const prefix = path(id);
      const title = cleanConversationTitle(value);
      if (!title) throw new ColliersError('INVALID_INPUT');
      return withAccountIndex(root, async () => {
        const { createdAt } = await readHeader(id, await list(prefix));
        const previous = await latestVersion(id);
        const timestamp = Math.max(Date.now(), previous ? Number(previous.slice(0, 13)) + 1 : 0);
        const version = `${String(timestamp).padStart(13, '0')}-${randomUUID()}`;
        const filename = titlePath(id, version);
        await write(filename, { title });
        if ((await list(prefix)).some(entry => entry.name === 'deleted.json')) {
          await removeFiles([filename]);
          throw new ColliersError('NOT_FOUND');
        }
        const latest = await latestVersion(id);
        const heading = latest && latest > version ? await versionedTitle(id, latest)
          : { title, titleVersion: version, titleUpdatedAt: new Date(timestamp).toISOString() };
        await updateIndex(id, { id, createdAt, ...heading });
        return { id, createdAt, title: heading.title };
      });
    },
    async remove(id) {
      const prefix = path(id);
      const entries = await list(prefix);
      if (!entries.some(entry => entry.name === 'deleted.json')) {
        await readHeader(id, entries);
        try { await write(prefix + '/deleted.json', { deletedAt: new Date().toISOString() }); }
        catch (error) { if (!(error instanceof ColliersError) || error.code !== 'CONFLICT') throw error; }
      }
      try {
        // The account listing must see the deletion even if a stale index still contains this ID.
        try { await write(`${root}/${rootDeletionName(id)}`, { id }); }
        catch (error) { if (!(error instanceof ColliersError) || error.code !== 'CONFLICT') throw error; }
        const [objects, titles] = await Promise.all([list(prefix), list(root, titlePrefix(id))]);
        await removeFiles([
          ...objects.filter(entry => entry.name !== 'deleted.json').map(entry => prefix + '/' + entry.name),
          ...titles.filter(entry => entry.name.startsWith(titlePrefix(id)) && TITLE_OBJECT.test(entry.name)).map(entry => root + '/' + entry.name),
        ]);
      } finally {
        await withAccountIndex(root, () => updateIndex(id)).catch(() => undefined);
      }
    },
  };
}
