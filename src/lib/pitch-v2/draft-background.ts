import type { PitchDraft, PitchJournalInput, PreparedJournal } from './draft-store';
import { packDraft } from './draft-packing';

type Job = { type: 'journal'; input: PitchJournalInput } | { type: 'pack'; input: PitchDraft };
let worker: Worker | undefined;
let serial = 0;
let unavailable = false;
const running = new Map<number, (result?: unknown) => void>();

function stop() {
  worker?.terminate();
  worker = undefined;
  unavailable = true;
  for (const reply of running.values()) reply();
  running.clear();
}

// Keep a single worker for the editor. It receives no authorization, storage
// handles or URLs. Only the current editor can persist its validated reply.
function dispatch<T>(job: Job): Promise<T | undefined> | undefined {
  if (unavailable || typeof window === 'undefined' || typeof Worker === 'undefined') return;
  try {
    if (!worker) {
      worker = new Worker(new URL('./draft-worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }) => {
        const reply = running.get(data.id);
        running.delete(data.id);
        reply?.(data.result);
      };
      worker.onerror = stop;
      worker.onmessageerror = stop;
    }
    const id = ++serial;
    const task = new Promise<T | undefined>(resolve => {
      const timeout = setTimeout(() => { running.delete(id); resolve(undefined); }, 10_000);
      running.set(id, value => { clearTimeout(timeout); resolve(value as T | undefined); });
    });
    worker.postMessage({ id, ...job });
    return task;
  } catch { stop(); }
}

type Pending = { input: PitchJournalInput; done: (result?: PreparedJournal) => void };
const journalQueue = new Map<string, { latest?: Pending }>();

// Bound structured cloning to one in-flight deck plus the latest edit. The
// editor's pagehide handler independently serializes any outstanding edit.
export function backgroundJournal(input: PitchJournalInput): Promise<PreparedJournal | undefined> | undefined {
  const key = input.stamp.editor;
  const state = journalQueue.get(key);
  if (state) {
    state.latest?.done();
    return new Promise(done => { state.latest = { input, done }; });
  }
  const first = dispatch<PreparedJournal>({ type: 'journal', input });
  if (!first) return;
  const holder: { latest?: Pending } = {};
  journalQueue.set(key, holder);
  function advance() {
    const pending = holder.latest;
    if (!pending) { journalQueue.delete(key); return; }
    holder.latest = undefined;
    void Promise.resolve(dispatch<PreparedJournal>({ type: 'journal', input: pending.input }))
      .then(pending.done).finally(advance);
  }
  return first.finally(advance);
}

export async function backgroundPack(input: PitchDraft) {
  return await dispatch<Awaited<ReturnType<typeof packDraft>>>({ type: 'pack', input }) ?? packDraft(input);
}
