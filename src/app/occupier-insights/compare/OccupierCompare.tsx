'use client';

import { useEffect, useRef, useState } from 'react';
import { useAppSession } from '@/src/components/SessionProvider';
import { useWorkspaceOrigin } from '@/src/components/WorkspaceTrail';
import { ReaderCompare } from '@/src/components/research-studio/reader/ReaderCompare';
import { useReadingState } from '@/src/components/research-studio/reader/useReadingState';
import { occupierSections, parseReadingState } from '@/src/lib/research-studio/readingState';
import styles from '@/src/components/research-studio/reader/compare.module.css';
import { OccupierArticle } from '../v3/OccupierReading';

const currentPath = '/occupier-insights/v2';

// 现有专题自行维护地址、样式与滚动位置。只向外提供清洗后的独立阅读链接。
function CurrentArticle({ visible, onHref }: { visible: boolean; onHref: (value: string) => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [opened, setOpened] = useState(visible);
  const [version, setVersion] = useState(0);
  if (visible && !opened) setOpened(true);
  useEffect(() => {
    const child = frame.current?.contentWindow;
    if (!visible || !child || !version) return;
    // 监听当前文档。窗口离开本站后，其 WindowProxy 不再允许注册或移除事件。
    const listeners = new AbortController();
    let scheduled = 0;
    function read() {
      scheduled = 0;
      if (!child) return;
      try {
        if (child.location.origin !== window.location.origin || child.location.pathname !== currentPath) return;
        const { industry, strategy, check, section } = parseReadingState('occupier', child.location.href);
        const params = new URLSearchParams();
        if (industry) params.set('industry', industry);
        if (strategy) params.set('strategy', strategy);
        if (check) params.set('check', check);
        const active = occupierSections.filter(id => {
          const rect = child.document.getElementById(id)?.getBoundingClientRect();
          return rect && rect.height > 0 && rect.top <= child.innerHeight * .3;
        }).at(-1) ?? section;
        onHref(currentPath + (params.size ? '?' + params : '') + (active ? '#' + active : ''));
      } catch {
        // 单独的窗口已离开本站时，保留最后一次可验证的阅读位置。
      }
    }
    function schedule() { if (!scheduled) scheduled = requestAnimationFrame(read); }
    const events = ['scroll', 'hashchange', 'popstate', 'occupier-selection'];
    read();
    try {
      if (child.location.origin === window.location.origin && child.location.pathname === currentPath) {
        for (const event of events) child.addEventListener(event, schedule, { signal: listeners.signal });
      }
    } catch {
      listeners.abort();
    }
    return () => {
      cancelAnimationFrame(scheduled);
      listeners.abort();
    };
  }, [onHref, version, visible]);
  if (!opened) return null;
  return <iframe ref={frame} title="现有企业办公需求洞察" className={styles.frame}
    src={currentPath} onLoad={() => setVersion(value => value + 1)} />;
}

export function OccupierCompare() {
  const reading = useReadingState('occupierCompare');
  const { session, status } = useAppSession();
  const origin = useWorkspaceOrigin();
  const signedIn = status === 'authenticated' && !!session?.user.id;
  const [otherHref, setOtherHref] = useState(currentPath);
  return (
    <ReaderCompare kind="occupier" title="企业办公需求洞察对照" reading={reading}
      back={signedIn ? origin.href === '/' ? { href: '/research', label: '返回研究报告中心' } : origin : undefined}
      otherTitle="现有专题" otherHref={otherHref}
      renderReading={pane => <OccupierArticle reading={reading} {...pane} />}
      renderOther={({ visible }) => <CurrentArticle visible={visible} onHref={setOtherHref} />}
    />
  );
}
