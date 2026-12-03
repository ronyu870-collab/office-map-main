'use client';

import { Component, type ReactNode } from 'react';
import Link from 'next/link';
import styles from './workspace.module.css';

export function WorkspaceState({ title, description, action, loading, homeQuery }: {
  title: string; description?: string; action?: ReactNode; loading?: boolean; homeQuery?: boolean;
}) {
  return <main className={styles.fallback}>
    <div className={styles.fallbackContent}>
      <h1 role={loading ? 'status' : undefined}>{title}</h1>
      {description && <p className={styles.muted}>{description}</p>}
      {!loading && <div className={styles.actions}>{action}{homeQuery ? <Link href="/?aiLegacy=1#colliers-ai">使用旧版查询</Link> : <Link href="/">返回主页</Link>}<Link href="/intelligence">旧版智能查询</Link></div>}
    </div>
  </main>;
}

export function WorkspaceRecovery({ retry }: { retry: () => void }) {
  return <WorkspaceState title="页面暂时无法显示" description="重新加载后，可在历史里打开已保存的会话。"
    action={<button type="button" onClick={retry}>重新加载工作区</button>} />;
}

export class ColliersAiErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean }> {
  state = { hasError: false };

  static getDerivedStateFromError() { return { hasError: true }; }

  render() {
    return this.state.hasError ? <WorkspaceRecovery retry={() => this.setState({ hasError: false })} /> : this.props.children;
  }
}
