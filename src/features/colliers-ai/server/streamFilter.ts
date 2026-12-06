const MAX_BUFFERED_NARRATION_CHARS = 200;

const PRE_TOOL_NARRATION_PATTERN = /^(?:(?:I(?:'ll|\s+will|\s+am\s+going\s+to)?|Let\s+me|First[,:\s]|Checking|Querying|Searching|Looking|Pulling|Fetching|Gathering|Retrieving|Sure[!,.:\s]|Okay[!,.:\s]|OK[!,.:\s])|(?:我先|我会|我将|让我|好的[，,。！!]?\s*(?:我|先|让)|下面我|接下来我|首先我|先为您|先帮你|正在为您|正在(?:查询|核实|拉取|检索)))/i;

const SHORT_NARRATION_START_PATTERN = /^(?:I(?:'|’)?|L|Le|Let|S|Su|O|Ok|我|让|好|先|正)$/i;

export function looksLikePreToolNarration(text: string): boolean {
  const trimmed = text.trimStart();
  if (!trimmed) return true;
  if (PRE_TOOL_NARRATION_PATTERN.test(trimmed)) return true;
  return trimmed.length <= 4 && SHORT_NARRATION_START_PATTERN.test(trimmed);
}

/**
 * Suppresses short transition announcements emitted before a tool call (for example
 * "I'll pull..." or "我先核实...") while preserving real answers and live streaming.
 */
export function suppressPreToolNarration<T extends { type: string }>(
  stream: ReadableStream<T>,
  idleFlushMs = 350,
): ReadableStream<T> {
  const reader = stream.getReader();
  let closed = false;
  let pending: T[] | null = null;
  let pendingId: string | null = null;
  let pendingText = '';
  const droppedTextIds = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const chunkId = (chunk: T) => {
    const id = (chunk as { id?: unknown }).id;
    return typeof id === 'string' ? id : null;
  };

  const clearTimer = () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  };

  return new ReadableStream<T>({
    start(controller) {
      const flush = () => {
        clearTimer();
        if (!pending || closed) return;
        const chunks = pending;
        pending = null;
        pendingId = null;
        pendingText = '';
        for (const chunk of chunks) controller.enqueue(chunk);
      };

      const drop = () => {
        clearTimer();
        if (pending && pendingId && !pending.some(chunk => chunk.type === 'text-end')) {
          droppedTextIds.add(pendingId);
        }
        pending = null;
        pendingId = null;
        pendingText = '';
      };

      void (async () => {
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) {
              flush();
              if (!closed) {
                closed = true;
                controller.close();
              }
              return;
            }
            if (closed) return;

            if (value.type === 'start-step') {
              flush();
              droppedTextIds.clear();
              controller.enqueue(value);
              continue;
            }

            if (value.type === 'text-start') {
              flush();
              const id = chunkId(value);
              if (id) droppedTextIds.delete(id);
              pending = [value];
              pendingId = id;
              pendingText = '';
              continue;
            }

            if (value.type === 'text-delta') {
              const id = chunkId(value);
              if (id && droppedTextIds.has(id)) continue;
              if (pending) {
                pending.push(value);
                const delta = (value as { text?: unknown }).text;
                if (typeof delta === 'string') pendingText += delta;
                clearTimer();
                if (pendingText.length >= MAX_BUFFERED_NARRATION_CHARS) {
                  flush();
                } else if (pendingText.trim().length > 0 && !looksLikePreToolNarration(pendingText)) {
                  timer = setTimeout(() => { flush(); }, idleFlushMs);
                }
                continue;
              }
            }

            if (value.type === 'text-end') {
              const id = chunkId(value);
              if (id && droppedTextIds.has(id)) {
                droppedTextIds.delete(id);
                continue;
              }
              if (pending) {
                clearTimer();
                pending.push(value);
                continue;
              }
            }

            if (value.type === 'tool-input-start' || value.type === 'tool-call') {
              drop();
              controller.enqueue(value);
              continue;
            }

            flush();
            controller.enqueue(value);
          }
        } catch (error) {
          flush();
          clearTimer();
          if (!closed) {
            closed = true;
            controller.error(error);
          }
        }
      })();
    },
    cancel(reason) {
      closed = true;
      clearTimer();
      pending = null;
      pendingId = null;
      pendingText = '';
      droppedTextIds.clear();
      return reader.cancel(reason);
    },
  });
}
