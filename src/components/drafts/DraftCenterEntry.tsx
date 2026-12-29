'use client';

import { Component, lazy, type ReactNode, Suspense, useState } from 'react';
import { Files } from 'lucide-react';

const PersonalDraftCenter = lazy(() => import('./PersonalDraftCenter'));

// A missing lazy chunk or malformed legacy record must not unmount an open form.
class DraftCenterBoundary extends Component<{ children: ReactNode; onClose: () => void }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed
      ? <span role="alert">暂时无法打开草稿中心。<button type="button" onClick={this.props.onClose}>关闭</button></span>
      : this.props.children;
  }
}

export function DraftCenterEntry() {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" title="个人草稿中心" aria-label="个人草稿中心" aria-haspopup="dialog"
      aria-expanded={open} onClick={() => setOpen(true)}
      className="inline-flex size-11 shrink-0 items-center justify-center rounded-md text-current hover:bg-current/10 focus-visible:outline-2 focus-visible:outline-offset-2 sm:size-9">
      <Files aria-hidden="true" size={18} strokeWidth={1.75} />
    </button>
    {open && <DraftCenterBoundary onClose={() => setOpen(false)}>
      <Suspense fallback={<span className="sr-only" role="status">正在打开个人草稿中心</span>}>
        <PersonalDraftCenter onClose={() => setOpen(false)} />
      </Suspense>
    </DraftCenterBoundary>}
  </>;
}
