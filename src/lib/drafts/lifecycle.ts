export function online() {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

type Subscriber = { resume: () => void; leave: () => void; offline: () => void };
const groups = new WeakMap<Window, ReturnType<typeof listen>>();

function listen(view: Window) {
  const page = view.document;
  const subscribers = new Set<Subscriber>();
  const resume = () => subscribers.forEach(item => item.resume());
  const leave = () => subscribers.forEach(item => item.leave());
  const offline = () => subscribers.forEach(item => item.offline());
  const visibility = () => { if (page.visibilityState === 'hidden') leave(); else resume(); };
  // A final keepalive write can finish after the window proxy is torn down.
  const removeView = view.removeEventListener.bind(view);
  const removePage = page.removeEventListener.bind(page);
  view.addEventListener('online', resume);
  view.addEventListener('offline', offline);
  view.addEventListener('pageshow', resume);
  page.addEventListener('visibilitychange', visibility);
  view.addEventListener('pagehide', leave);
  return { subscribers, dispose() {
    removeView('online', resume);
    removeView('offline', offline);
    removeView('pageshow', resume);
    removePage('visibilitychange', visibility);
    removeView('pagehide', leave);
  } };
}

/** One set of browser listeners per window, only while an editor or queue is live. */
export function bindDraftLifecycle(resume: () => void, leave: () => void, offline: () => void) {
  if (typeof window === 'undefined') return () => {};
  const view = window;
  const group = groups.get(view) ?? listen(view);
  groups.set(view, group);
  const item = { resume, leave, offline };
  group.subscribers.add(item);
  return () => {
    if (!group.subscribers.delete(item) || group.subscribers.size) return;
    groups.delete(view);
    group.dispose();
  };
}
