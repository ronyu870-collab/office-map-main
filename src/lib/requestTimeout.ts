class RequestTimeoutError extends Error {
  name = 'TimeoutError';
}

export async function runAbortable<T>(signal: AbortSignal, run: () => Promise<T>): Promise<T> {
  signal.throwIfAborted();
  let rejectOnAbort!: () => void;
  const aborted = new Promise<never>((_, reject) => {
    rejectOnAbort = () => reject(signal.reason);
    signal.addEventListener('abort', rejectOnAbort, { once: true });
  });
  try {
    const result = await Promise.race([aborted, Promise.resolve().then(() => {
      signal.throwIfAborted();
      return run();
    })]);
    signal.throwIfAborted();
    return result;
  } finally {
    signal.removeEventListener('abort', rejectOnAbort);
  }
}

export async function withRequestTimeout<T>(
  timeoutMs: number, parent: AbortSignal | null | undefined, run: (signal: AbortSignal) => Promise<T>,
  message = '请求超时，请稍后重试。',
): Promise<T> {
  const timer = new AbortController();
  const signal = parent ? AbortSignal.any([parent, timer.signal]) : timer.signal;
  const timeout = setTimeout(() => timer.abort(new RequestTimeoutError(message)), timeoutMs);
  try {
    return await runAbortable(signal, () => run(signal));
  } finally {
    clearTimeout(timeout);
  }
}
