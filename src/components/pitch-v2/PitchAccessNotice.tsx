import Link from 'next/link';
import { Button } from '@/src/components/ui/Button';
import type { PitchAccessIssue } from './client';

const messages: Record<PitchAccessIssue, string> = {
  denied: '当前账号没有使用 PPT Studio 的权限。',
  impersonation: '请退出模拟身份后再打开 PPT Studio。',
  session: '登录已失效，请重新登录后再打开 PPT Studio。',
  disabled: '新版 PPT Studio 尚未开放。',
  unavailable: '暂时无法打开 PPT Studio，请重试。',
};

export function PitchAccessNotice({ issue, retry, className, classicHref }: { issue: PitchAccessIssue; retry?: () => void; className?: string; classicHref?: string }) {
  return <div className={className} style={{ padding: '16px 20px' }}>
    <p role="alert">{messages[issue]}</p>
    <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginTop: 8 }}>
      <Link href="/" prefetch={false} style={{ textDecoration: 'underline', textUnderlineOffset: 4 }}>返回首页</Link>
      {classicHref && <Link href={classicHref} prefetch={false} style={{ textDecoration: 'underline', textUnderlineOffset: 4 }}>打开旧版工作台</Link>}
      {issue === 'session' && <Link href="/login" prefetch={false} style={{ textDecoration: 'underline', textUnderlineOffset: 4 }}>重新登录</Link>}
      {issue === 'unavailable' && retry && <Button variant="ghost" onClick={retry}>重试</Button>}
    </div>
  </div>;
}
