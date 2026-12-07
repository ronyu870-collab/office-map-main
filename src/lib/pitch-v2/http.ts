import 'server-only';
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { generateText } from 'ai';
import { controlledSdkModel, readModelControl } from '@/src/features/colliers-ai/server/modelControl';
import { loadDataAuthority, verifyQueryIdentity } from '@/src/lib/business-core';
import { createRpcAuditPort } from '@/src/lib/intelligence/query/auditStore';
import { pitchWritingStyle } from './locale';
import type { PitchWritingPort } from './planner';
import type { PitchRefineWritingPort } from './refine';
import { checkPitchAuthority, createPitchDataPort } from './server-data';

const auth = { persistSession: false, autoRefreshToken: false };
const privateHeaders = { 'Cache-Control': 'private, no-store', Vary: 'Authorization' };

export function pitchJson(body: unknown, status = 200) {
  return Response.json(body, { status, headers: privateHeaders });
}

async function authenticate(request: Request) {
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token || token.length > 16377) throw new Error('QUERY_UNAUTHENTICATED');
  if (process.env.PITCH_STUDIO_V2_ENABLED !== 'true') throw new Error('QUERY_DENIED');
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secret) throw new Error('QUERY_AUTHORITY_UNAVAILABLE');
  const noStoreFetch: typeof fetch = (input, init) => fetch(input, {
    ...init, cache: 'no-store', signal: AbortSignal.any([AbortSignal.timeout(12_000), ...(init?.signal ? [init.signal] : [])]),
  });
  const client = createClient(url, secret, { auth, global: { fetch: noStoreFetch } });
  const actor = await verifyQueryIdentity(request, client);
  const authority = await loadDataAuthority(client, actor, request.signal);
  if (!authority.grants.includes('query:catalog') || !authority.grants.includes('export:internal')) throw new Error('QUERY_DENIED');

  const context = { request, client, actor, authority };
  const ports = () => {
    const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    if (!key) throw new Error('QUERY_READ_UNAVAILABLE');
    const userClient = createClient(url, key, { auth, accessToken: async () => token, global: { fetch: noStoreFetch } });
    return createPitchDataPort({ ...context, userClient });
  };
  return { ...context, ports };
}
type PitchRequestContext = Awaited<ReturnType<typeof authenticate>>;

export function withPitchRequest(handler: (context: PitchRequestContext) => Promise<Response>) {
  return async (request: Request) => {
    try {
      const context = await authenticate(request);
      const response = await handler(context);
      if (response.ok) await checkPitchAuthority(context, request.signal);
      return response;
    } catch (error) {
      const code = error instanceof Error ? error.message : '';
      if (code === 'QUERY_UNAUTHENTICATED') return pitchJson({ error: '请先登录，再使用提案工作台。' }, 401);
      if (code === 'QUERY_DENIED') return pitchJson({ error: '当前账号没有查看选址资料的权限。' }, 403);
      if (code === 'PITCH_HANDOFF_CHANGED' || code === 'PITCH_SOURCE_CHANGED') return pitchJson({ error: '引用资料已发生变化，请返回来源重新审阅。' }, 409);
      if (code === 'PITCH_BUILDING_UNAVAILABLE') return pitchJson({ error: '部分候选楼宇已不可读取，请更新清单后重试。' }, 403);
      if (code === 'PITCH_ASSUMPTIONS_OUT_OF_RANGE') return pitchJson({ error: '测算金额超出可计算范围，请检查面积和费用假设。' }, 400);
      return pitchJson({ error: '暂时无法读取提案资料，请稍后重试。' }, 503);
    }
  };
}

function auditKeys() {
  const keyId = process.env.AI_QUERY_AUDIT_KEY_ID;
  const encryption = process.env.AI_QUERY_AUDIT_ENCRYPTION_KEY;
  const digest = process.env.AI_QUERY_AUDIT_DIGEST_KEY;
  if (keyId && /^[A-Za-z0-9_-]{1,80}$/.test(keyId) && encryption && /^[a-f0-9]{64}$/i.test(encryption)
    && digest && /^[a-f0-9]{64}$/i.test(digest) && encryption.toLowerCase() !== digest.toLowerCase()) {
    return { keyId, encryptionKey: Buffer.from(encryption, 'hex'), digestKey: Buffer.from(digest, 'hex') };
  }
}

export function pitchWriting(context: PitchRequestContext): PitchWritingPort {
  return async ({ stage, brief, language, tone }) => {
    const keys = auditKeys();
    if (!keys) return;
    const { request, client, actor, authority } = context;
    const requestId = randomUUID();
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(15000)]);
    const audit = createRpcAuditPort(client, actor, keys);
    let received = false;
    try {
      const control = await readModelControl(client, actor, signal);
      const model = controlledSdkModel({ client, identity: actor, control, requestId, signal, classification: 'internal',
        checkAuthority: current => checkPitchAuthority(context, current) });
      const system = stage === 'outline'
        ? '你是北京商业地产研究与办公选址顾问。仅输出 JSON 对象，键为 title、summary、titles。title 为不超过十四字且严格贴合传入 format（如季度市场简报、招商代理提案、单楼推介或办公选址方案）的提案标题，summary 为一句建议，titles 为与传入 slides 等长的短标题数组，每条不超过十四字且严格贴合该页 role，不得张冠李戴。'
        : '你是北京商业地产研究与办公选址顾问。仅输出纯字符串组成的 JSON 数组（不要嵌套对象），按传入专题顺序每项给出一句五十字以内的具体现场核对或谈判行动，不要重复专题名称前缀。';
      await audit.receive({ requestId, submittedText: brief, plan: { operation: 'pitch_copy', stage }, authority });
      received = true;
      await audit.append(requestId, 'running', { permissionRevision: authority.permissionRevision });
      const output = await (async () => {
        let usage: { inputTokens: number; outputTokens: number } | undefined;
        try {
          const response = await generateText({
            model: model.model, system: system + ' 只写标题和建议动作，省略事实判断、楼宇名称、数字及认证结果。 ' + pitchWritingStyle(language, tone),
            prompt: brief, abortSignal: signal, timeout: { stepMs: model.timeout },
            maxRetries: 0, maxOutputTokens: Math.min(model.maxOutputTokens, 1200),
          });
          const { inputTokens, outputTokens } = response.totalUsage;
          if (inputTokens !== undefined && outputTokens !== undefined) usage = { inputTokens, outputTokens };
          return JSON.parse(response.text.trim().replace(/^```(?:json)?\s*|\s*```$/gi, '')) as unknown;
        } finally {
          await model.settle(usage);
        }
      })();
      await audit.append(requestId, 'succeeded', { operation: 'pitch_copy' });
      return output;
    } catch {
      if (received) await audit.append(requestId, 'failed', { operation: 'pitch_copy' }).catch(() => undefined);
      return undefined;
    }
  };
}

export function pitchRefineWriting(context: PitchRequestContext): PitchRefineWritingPort {
  return async ({ instruction, scope, slots, language, tone }) => {
    const keys = auditKeys();
    if (!keys) return;
    const { request, client, actor, authority } = context;
    const requestId = randomUUID();
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(15000)]);
    const audit = createRpcAuditPort(client, actor, keys);
    let received = false;
    try {
      const control = await readModelControl(client, actor, signal);
      const model = controlledSdkModel({
        client, identity: actor, control, requestId, signal, classification: 'internal',
        checkAuthority: current => checkPitchAuthority(context, current),
      });
      const system = '你是北京商业地产选址顾问编辑。仅输出一个扁平 JSON 对象，键名必须严格取自输入 slots 的 path，值为修改后的单行文字，不超过该项 maxLength。严禁新增原文没有的数字、百分比、面积、租金或认证结论，保持专业克制的咨询口吻。只返回有实质改变的字段。' + pitchWritingStyle(language, tone);
      const brief = JSON.stringify({ scope, instruction: instruction.slice(0, 400),
        slots: slots.filter(slot => !/(?:^|\.)speakerNotes$/i.test(slot.path)) });
      await audit.receive({ requestId, submittedText: brief, plan: { operation: 'pitch_refine', scope }, authority });
      received = true;
      await audit.append(requestId, 'running', { permissionRevision: authority.permissionRevision });
      const output = await (async () => {
        let usage: { inputTokens: number; outputTokens: number } | undefined;
        try {
          const response = await generateText({
            model: model.model, system, prompt: brief, abortSignal: signal,
            timeout: { stepMs: model.timeout }, maxRetries: 0,
            maxOutputTokens: Math.min(model.maxOutputTokens, 1200),
          });
          const { inputTokens, outputTokens } = response.totalUsage;
          if (inputTokens !== undefined && outputTokens !== undefined) usage = { inputTokens, outputTokens };
          return JSON.parse(response.text.trim().replace(/^```(?:json)?\s*|\s*```$/gi, '')) as unknown;
        } finally {
          await model.settle(usage);
        }
      })();
      await audit.append(requestId, 'succeeded', { operation: 'pitch_refine' });
      return output;
    } catch {
      if (received) await audit.append(requestId, 'failed', { operation: 'pitch_refine' }).catch(() => undefined);
      return undefined;
    }
  };
}
