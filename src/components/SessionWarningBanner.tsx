'use client';

import { useEffect, useRef, useState } from 'react';

interface SessionWarningBannerProps {
  /** 剩余秒数 */
  remainingSeconds: number;
  /** 点击"继续使用"按钮的回调 */
  onContinue: () => void;
  /** 是否显示横幅 */
  visible: boolean;
}

const activityEvents = ['mousemove', 'pointerdown', 'keydown', 'scroll', 'click'] as const;

export function SessionWarningBanner({ remainingSeconds, onContinue, visible }: SessionWarningBannerProps) {
  return visible ? <Countdown key={remainingSeconds} remainingSeconds={remainingSeconds} onContinue={onContinue} /> : null;
}

function Countdown({ remainingSeconds, onContinue }: Omit<SessionWarningBannerProps, 'visible'>) {
  const [countdown, setCountdown] = useState(remainingSeconds);
  const resume = useRef(onContinue);
  const resumed = useRef(false);
  useEffect(() => { resume.current = onContinue; }, [onContinue]);

  useEffect(() => {
    resumed.current = false;
    const expires = Date.now() + remainingSeconds * 1000;
    const interval = setInterval(() => {
      const remaining = Math.max(0, Math.ceil((expires - Date.now()) / 1000));
      setCountdown(remaining);
      if (!remaining) clearInterval(interval);
    }, 1000);
    const onActivity = (event: Event) => {
      if (event.type === 'pointerdown' && event.target instanceof Element && event.target.closest('[data-session-warning]')) return;
      if (resumed.current || Date.now() >= expires || document.visibilityState === 'hidden') return;
      resumed.current = true;
      clearInterval(interval);
      resume.current();
    };
    activityEvents.forEach(name => window.addEventListener(name, onActivity, { capture: true, passive: true }));
    return () => {
      clearInterval(interval);
      activityEvents.forEach(name => window.removeEventListener(name, onActivity, true));
    };
  }, [remainingSeconds]);
  const time = Math.floor(countdown / 60) + ':' + String(countdown % 60).padStart(2, '0');
  return (
    <div data-session-warning="" role="alert" className="fixed inset-x-0 top-[var(--simulation-height,0px)] z-[var(--cd-z-session)] border-b border-amber-300 bg-[var(--cd-color-warning-soft)] px-3 py-2 text-sm text-amber-950 shadow-sm">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-3">
        <span>长时间未操作，<strong className="tabular-nums">{time}</strong> 后将自动退出。</span>
        <button type="button" className="min-h-11 shrink-0 rounded-[var(--cd-radius-md)] border border-amber-700 px-3 font-medium hover:bg-amber-100">
          继续使用
        </button>
      </div>
    </div>
  );
}
