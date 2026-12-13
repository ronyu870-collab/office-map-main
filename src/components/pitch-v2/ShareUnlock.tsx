'use client';

import { useState } from 'react';
import styles from './presentation.module.css';

export function ShareUnlock({ shareId }: { shareId: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <main className={styles.unavailable}>
    <form className={styles.unlock} method="post" onSubmit={async event => {
      event.preventDefault();
      if (busy) return;
      setBusy(true);
      setError('');
      const password = new FormData(event.currentTarget).get('password');
      try {
        const result = await fetch(`/api/intelligence/pitch/shared/${shareId}/unlock`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }),
          cache: 'no-store', signal: AbortSignal.timeout(12000),
        });
        if (result.status === 204) { window.location.reload(); return; }
        setError(result.status === 429 ? '尝试次数过多，请稍后重试。' : '访问密码错误或链接已失效。');
      } catch { setError('暂时无法验证，请稍后重试。'); }
      finally { setBusy(false); }
    }}>
      <h1>此演示受密码保护</h1>
      <label>访问密码<input name="password" type="password" required maxLength={128} autoComplete="current-password" /></label>
      {error && <p role="alert">{error}</p>}
      <button type="submit" disabled={busy}>{busy ? '正在验证…' : '查看演示'}</button>
    </form>
  </main>;
}
