import { visit } from 'jsonc-parser';
import { z } from 'zod';

export function parseStructuredJson(content: string): unknown {
  const body = content.trim();
  const input = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(body)?.[1] ?? body;
  // JSON.parse enforces strict syntax. The visitor sees decoded keys before duplicates disappear.
  const keys: Set<string>[] = [];
  const value: unknown = JSON.parse(input);
  visit(input, {
    onObjectBegin() { keys.push(new Set()); },
    onObjectEnd() { keys.pop(); },
    onObjectProperty(key) {
      const current = keys.at(-1)!;
      if (current.has(key) || ['__proto__', 'constructor', 'prototype'].includes(key)) {
        throw new SyntaxError('Duplicate or unsafe JSON field');
      }
      current.add(key);
    },
  });
  return value;
}

type Provider = 'deepseek' | 'openai';
export function nativeJsonFormat(provider: Provider, schema?: z.ZodType) {
  return provider === 'openai' && schema
    ? { type: 'json_schema', json_schema: { name: 'result', strict: true, schema: z.toJSONSchema(schema, { target: 'draft-7' }) } } as const
    : { type: 'json_object' } as const;
}

export class StructuredJsonError extends SyntaxError {
  readonly kind: 'json_parse' | 'schema_invalid';
  constructor(kind: StructuredJsonError['kind']) { super(kind); this.kind = kind; }
}

/** Transport owns admission and settlement for EACH attempt. Never retry transport/policy errors. */
export async function callStructuredJson<T>(input: {
  provider: Provider;
  schema: z.ZodType<T>;
  strictOpenAI?: boolean;
  singleAttempt?: boolean;
  send: (request: { response_format: ReturnType<typeof nativeJsonFormat>; correction: string; retryReason?: StructuredJsonError['kind'] }) => Promise<string>;
}): Promise<T> {
  const response_format = nativeJsonFormat(input.provider, input.strictOpenAI ? input.schema : undefined);
  let correction = '';
  let retryReason: StructuredJsonError['kind'] | undefined;
  for (let attempt = 0; ; attempt++) {
    const text = await input.send({ response_format, correction, ...(retryReason && { retryReason }) });
    let kind: StructuredJsonError['kind'] = 'json_parse';
    let detail = 'JSON 语法错误、重复字段或不安全字段';
    try {
      const result = input.schema.safeParse(parseStructuredJson(text));
      if (result.success) return result.data;
      kind = 'schema_invalid';
      detail = result.error.issues.slice(0, 6).map(issue =>
        issue.path.join('.').replace(/[^\w.]/g, '').slice(0, 80) + ' ' + issue.code).join(', ');
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
    if (attempt || input.singleAttempt) throw new StructuredJsonError(kind);
    retryReason = kind;
    correction = '上次结果未通过核验（' + detail + '）。请按指定结构重新输出一个完整 JSON 对象，不要附加说明。';
  }
}
