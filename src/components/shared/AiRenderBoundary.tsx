'use client';

import * as React from 'react';
import { Button } from '@/src/components/ui/Button';

type Props = { surface: 'workspace' | 'result'; resetKey: unknown; children: React.ReactNode };

export class AiRenderBoundary extends React.Component<Props, { failed: boolean; resetKey: unknown }> {
  state = { failed: false, resetKey: this.props.resetKey };

  static getDerivedStateFromError() { return { failed: true }; }

  static getDerivedStateFromProps(props: Props, state: { resetKey: unknown }) {
    return props.resetKey !== state.resetKey ? { failed: false, resetKey: props.resetKey } : null;
  }

  componentDidCatch() {
    console.warn('AI_RENDER_ERROR', { surface: this.props.surface });
  }

  render() {
    if (!this.state.failed) return this.props.children;
    const workspace = this.props.surface === 'workspace';
    return <div>
      <p role="status">{workspace ? 'AI 工作区暂时无法显示。' : '这条回答暂时无法显示。'}</p>
      <Button variant="secondary" onClick={() => this.setState({ failed: false })}>
        {workspace ? '重试打开工作区' : '重试显示结果'}
      </Button>
    </div>;
  }
}
