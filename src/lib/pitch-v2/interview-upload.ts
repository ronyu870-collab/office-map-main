import { materialExcerpt } from './material-excerpt';
import { briefTableText } from './brief-table';
import 'server-only';
import { createHash } from 'node:crypto';
import { children, first, openSafeArchive, paragraphText } from '@/src/lib/intelligence/knowledge/safeArchive';
import { readPitchBriefDocument } from './brief-files';
import { extractBriefMaterial, mergeBriefMaterials, type BriefMaterial } from './brief-material';
import { cleanPitchText } from './intake';
import { withInterviewDeadline } from './interview-deadline';
import { pitchCopy, type PitchLanguage } from './locale';
import { pitchInterviewRequestSchema, type PitchInterviewNotice, type PitchInterviewRequest } from './interview';

const jsonLimit = 3 * 1024 * 1024;
const uploadLimit = 4 * 1024 * 1024;
const uploadsMax = 6;
const readDuration = 9_000;

class InterviewUploadError extends Error {
  constructor(readonly status: 400 | 413) { super('PITCH_INTERVIEW_INPUT'); }
}

async function boundedBody(request: Request, limit: number) {
  if (Number(request.headers.get('content-length')) > limit) throw new InterviewUploadError(413);
  if (!request.body) throw new InterviewUploadError(400);
  const reader = request.body.getReader();
  const abort = () => { void reader.cancel(request.signal.reason).catch(() => undefined); };
  request.signal.addEventListener('abort', abort, { once: true });
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      request.signal.throwIfAborted();
      const { done, value } = await reader.read();
      request.signal.throwIfAborted();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        void reader.cancel().catch(() => undefined);
        throw new InterviewUploadError(413);
      }
      chunks.push(value);
    }
  } finally {
    request.signal.removeEventListener('abort', abort);
    reader.releaseLock();
  }
  const result = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

async function readDocument(file: File, signal: AbortSignal) {
  signal.throwIfAborted();
  if (/\.(?:docx|xlsx)$/i.test(file.name)) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    signal.throwIfAborted();
    const archive = await openSafeArchive(bytes);
    signal.throwIfAborted();
    if (/\.docx$/i.test(file.name)) {
      const document = first(archive.xml('word/document.xml'), 'body');
      const content = document?.children.map(block => block.name === 'tbl'
        ? briefTableText(children(block, 'tr').map(row => children(row, 'tc').map(paragraphText)))
        : paragraphText({ name: 'body', attrs: {}, value: '', children: [block] })).join('\n\n') ?? '';
      const { text, privateMaterial, redactedContact, redaction } = cleanPitchText(content);
      const material = mergeBriefMaterials([extractBriefMaterial(text), {
        markets: [], quotes: [], review: privateMaterial ? ['private-boundary'] : undefined,
      }]);
      const excerpt = materialExcerpt(text);
      return { text: excerpt, truncated: excerpt !== text, material, redactedContact, redaction };
    }
    for (const name of archive.names) archive.read(name);
  }
  return readPitchBriefDocument(file, signal);
}

function uploadNotice(language: PitchLanguage, name: string, code: PitchInterviewNotice['code']): PitchInterviewNotice {
  const copy = code === 'duplicate-material' ? ['已合并重复资料', 'Duplicate material combined']
    : code === 'empty-material' ? ['没有可读取的正文，请粘贴关键段落', 'No readable text. Paste the key passages.']
      : ['已摘取各章节和表格中的部分内容', 'Selected excerpts from sections and tables.'];
  return { code, message: `${name} · ${pitchCopy(language, copy[0], copy[1])}` };
}

async function addDocuments(input: PitchInterviewRequest, files: File[], signal: AbortSignal) {
  const language = input.language ?? input.handoff?.language ?? 'zh';
  const notices: PitchInterviewNotice[] = [];
  const intake = input.intake ?? { answers: [], materials: [] };
  const retained: { name: string; material: BriefMaterial; redactedContact?: boolean }[] = [];
  const seen = new Set<string>();
  const available = Math.max(0, uploadsMax - intake.materials.length);
  const unique: File[] = [];
  for (const file of files.slice(0, uploadsMax)) {
    signal.throwIfAborted();
    const fingerprint = createHash('sha256').update(new Uint8Array(await file.arrayBuffer())).digest('hex');
    if (seen.has(fingerprint)) notices.push({ code: 'duplicate-material',
      message: pitchCopy(language, '已合并重复资料。', 'Duplicate materials were combined.') });
    else unique.push(file);
    seen.add(fingerprint);
  }
  if (unique.length > available || files.length > uploadsMax) {
    notices.push({ code: 'material-limited', message: pitchCopy(language, '最多读取 6 份资料。', 'Up to six documents can be read.') });
  }
  const selected = unique.slice(0, available);
  const documents = await Promise.all(selected.map(file => withInterviewDeadline(current => readDocument(file, current), readDuration, signal).catch(() => undefined)));
  signal.throwIfAborted();
  for (const [i, document] of documents.entries()) {
    const label = cleanPitchText(selected[i].name);
    const name = label.text.slice(0, 160) || pitchCopy(language, `资料 ${i + 1}`, `Document ${i + 1}`);
    if (label.privateMaterial) {
      retained.push({ name: '', material: { markets: [], quotes: [], review: ['private-boundary'] } });
      continue;
    }
    const text = document?.text ?? '';
    const redactedContact = label.redactedContact || document?.redactedContact;
    if (document?.truncated) {
      notices.push(uploadNotice(language, pitchCopy(language, `资料 ${i + 1}`, `Document ${i + 1}`), 'material-limited'));
    }
    if (document) retained.push({ name, material: document.material, redactedContact });
    else if (redactedContact) retained.push({ name, material: { markets: [], quotes: [] }, redactedContact });
    if (!/[\p{L}\p{N}]/u.test(text)) {
      // Source names are unnecessary in notices and can themselves hold sensitive customer names.
      notices.push(uploadNotice(language, pitchCopy(language, `资料 ${i + 1}`, `Document ${i + 1}`), 'empty-material'));
      continue;
    }
    intake.materials.push({ name, text, ...(document?.redaction.count && { redaction: document.redaction }) });
  }
  return { input: { ...input, intake }, notices, materials: retained };
}

export async function readPitchInterviewRequest(request: Request) {
  let raw: unknown;
  let files: File[] = [];
  const contentType = request.headers.get('content-type') ?? '';
  const multipart = contentType.startsWith('multipart/form-data');
  try {
    const body = await boundedBody(request, multipart ? uploadLimit : jsonLimit);
    if (multipart) {
      const form = await new Response(body, { headers: { 'Content-Type': contentType } }).formData();
      const payload = form.get('input');
      if (typeof payload !== 'string' || payload.length > jsonLimit) throw new InterviewUploadError(400);
      raw = JSON.parse(payload) as unknown;
      files = form.getAll('files').filter((file): file is File => typeof file !== 'string');
    } else {
      raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body)) as unknown;
    }
    const parsed = pitchInterviewRequestSchema.safeParse(raw);
    if (!parsed.success) throw new InterviewUploadError(400);
    if (!files.length) return { input: parsed.data, notices: [], materials: [] };
    return await addDocuments(parsed.data, files, request.signal);
  } catch (error) {
    if (request.signal.aborted) throw error;
    return { status: error instanceof InterviewUploadError ? error.status : 400 };
  }
}
