import { z } from 'zod';
import { withRequestTimeout } from '@/src/lib/requestTimeout';
import type { PitchDraft } from './draft-store';

// Deduplicate repeated photo slots across attachments, outline, snapshots and slides.
// The outer identity is needed by the versioned SQL write contract.
const maxExpanded = 24 * 1024 * 1024;
const packed = z.strictObject({ id: z.string(), title: z.string(), format: z.literal('pitch-draft/gzip-1'),
  bytes: z.string().min(1).max(4_000_000) });

function binary(bytes: Uint8Array) {
  let result = '';
  for (let i = 0; i < bytes.length; i += 8192) result += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return result;
}

export async function packDraft(draft: PitchDraft) {
  const media = new Map<string, number>();
  const json = JSON.stringify(draft, (_, value) => {
    if (typeof value !== 'string' || !/^data:image\//i.test(value)) return value;
    if (!media.has(value)) media.set(value, media.size);
    return { $pitchPhoto: media.get(value) };
  });
  if (!media.size && json.length < 96_000) return draft;
  if (typeof CompressionStream === 'undefined') return draft;
  const raw = JSON.stringify([[...media.keys()], json]);
  const encoded = new TextEncoder().encode(raw);
  if (encoded.length > maxExpanded || new TextEncoder().encode(JSON.stringify(draft)).length > maxExpanded) {
    throw new RangeError('PITCH_DRAFT_SIZE');
  }
  const stream = new Response(encoded).body!.pipeThrough(new CompressionStream('gzip'));
  const compressed = new Uint8Array(await new Response(stream).arrayBuffer());
  return { id: draft.id, title: draft.title, format: 'pitch-draft/gzip-1', bytes: btoa(binary(compressed)) };
}

export async function unpackDraft(input: unknown): Promise<unknown> {
  if (!input || typeof input !== 'object' || !('format' in input)) return input;
  const envelope = packed.parse(input);
  const bytes = Uint8Array.from(atob(envelope.bytes), c => c.charCodeAt(0));
  const reader = new Response(bytes).body!.pipeThrough(new DecompressionStream('gzip')).getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let length = 0, text = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxExpanded) throw new RangeError('PITCH_DRAFT_SIZE');
      text += decoder.decode(value, { stream: true });
    }
  } finally { await withRequestTimeout(100, undefined, () => reader.cancel()).catch(() => {}); }
  const [media, json] = z.tuple([z.array(z.string().regex(/^data:image\//i)).max(1024), z.string()])
    .parse(JSON.parse(text + decoder.decode()));
  const sizes = media.map(value => new TextEncoder().encode(value).length);
  let expanded = new TextEncoder().encode(json).length;
  const draft = JSON.parse(json, (_, value) => {
    if (!value || typeof value !== 'object' || !Object.hasOwn(value, '$pitchPhoto')) return value;
    const i = value.$pitchPhoto;
    if (!Number.isInteger(i) || !media[i] || Object.keys(value).length !== 1) throw new Error('PITCH_DRAFT_INVALID');
    expanded += sizes[i] - JSON.stringify(value).length;
    if (expanded > maxExpanded) throw new RangeError('PITCH_DRAFT_SIZE');
    return media[i];
  });
  if (draft?.id !== envelope.id || draft.title !== envelope.title) throw new Error('PITCH_DRAFT_INVALID');
  return draft;
}
