export function withInterviewDeadline<T>(run: (signal: AbortSignal) => Promise<T>, milliseconds: number,
  parent?: AbortSignal): Promise<T> {
  const controller = new AbortController();
  const signal = parent ? AbortSignal.any([parent, controller.signal]) : controller.signal;
  signal.throwIfAborted();

  let cleanup = () => {};
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => controller.abort(new DOMException('PITCH_INTERVIEW_TIMEOUT', 'TimeoutError')), milliseconds);
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    cleanup = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
    };
    Promise.resolve().then(() => {
      signal.throwIfAborted();
      return run(signal);
    }).then(resolve, reject);
  }).finally(() => cleanup());
}
