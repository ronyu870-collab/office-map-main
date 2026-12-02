'use client';

import * as React from 'react';
import { Button } from '@/src/components/ui/Button';
import styles from './HomeQuery.module.css';

export type QueryRecoveryActions = { busy?: boolean; onRetry?: () => void; onRecover?: () => void };
type Props = QueryRecoveryActions & {
  surface: 'workspace' | 'turn' | 'result';
  requestId?: string;
  resetKey?: unknown;
  children: React.ReactNode;
  onReset?: () => void;
};
const knownCodes = new Set(['MULTI_METRIC_METADATA_INVALID', 'MULTI_METRIC_COLUMNS_INVALID',
  'MULTI_METRIC_ANALYSIS_INVALID', 'RESULT_METRIC_NOT_AVAILABLE']);

export class HomeQueryBoundary extends React.Component<Props, { failed: boolean; resetKey: unknown }> {
  state = { failed: false, resetKey: this.props.resetKey };

  static getDerivedStateFromError() { return { failed: true }; }

  static getDerivedStateFromProps(props: Props, state: { resetKey: unknown }) {
    return props.resetKey !== state.resetKey ? { failed: false, resetKey: props.resetKey } : null;
  }

  componentDidCatch(error: unknown) {
    const { surface, requestId } = this.props;
    const code = error instanceof Error && knownCodes.has(error.message) ? error.message : 'RENDER_FAILED';
    console.warn('AI_RENDER_ERROR', { surface, code,
      ...(/^[a-f0-9-]{36}$/i.test(requestId ?? '') ? { requestId } : {}) });
  }

  render() {
    const { children, surface, busy, onRetry, onRecover, onReset } = this.props;
    if (!this.state.failed) return children;
    const workspace = surface === 'workspace';
    return <div className={styles.turnActions}>
      <p role="status">{workspace ? 'AI 工作区暂时无法显示，可以重试打开。' : '这条回答暂时无法显示，可以重试或检查原请求。'}</p>
      <div className={styles.actions}>
        <Button variant="secondary" disabled={busy} onClick={onRetry ?? (() => { onReset?.(); this.setState({ failed: false }); })}>
          {onRetry ? '重试本次请求' : workspace ? '重试打开工作区' : '重试显示结果'}
        </Button>
        {onRecover && <Button variant="ghost" disabled={busy} onClick={onRecover}>检查状态并恢复结果</Button>}
      </div>
    </div>;
  }
}
