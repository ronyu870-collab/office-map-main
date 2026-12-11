'use client';

import { useEffect, useState } from 'react';
import type { AiReadiness } from '@/src/lib/intelligence/control/readinessView';
import { ManagementError, requestAiReadiness, type ManagementScope } from '@/src/services/aiManagementClient';

const chatLabel = {
  openai: '已就绪 · OpenAI 常规档',
  'deepseek-flash': '已就绪 · DeepSeek Flash',
  deepseek: '已就绪 · DeepSeek 常规档',
  disabled: '未启用',
};
const deepReason = {
  paused: '付费模型调用已暂停',
  'route-unavailable': '深度模型暂不可调用',
  'not-configured': '未配置可用的 Pro 深度档',
};
const visionLabel = {
  ready: '已就绪',
  'not-configured': '未配置可用模型',
  restricted: '当前设置限制使用',
  budget: '当前预算不足',
  unknown: '暂时无法核对',
};
const knowledgeLabel = {
  'vector-configured': '真实向量语义检索（BGE-M3）已配置',
  local: '本地关键词与同义词检索',
  unavailable: '向量检索配置不可用',
};

function accessText(access: AiReadiness['modules']['ai']['access']) {
  return access === 'available' ? '当前账号可用' : access === 'denied' ? '当前账号不可用' : '暂时无法核对当前账号';
}

function ModuleTable({ modules }: { modules: AiReadiness['modules'] }) {
  const { ai, pitch, leaseReview, photoPreview } = modules;
  const limited = [ai.listedCount ? `名单 ${ai.listedCount} 人` : '', ai.percent ? `${ai.percent}% 灰度` : ''].filter(Boolean).join('、');
  const aiScope = { global: '向所有获权账号开放', limited: `按范围灰度（${limited}）`, paused: '已暂停', off: '未开放' }[ai.scope];
  return <table className="cc-readiness-matrix">
    <thead><tr><th scope="col">模块</th><th scope="col">开放状态及可用范围</th></tr></thead>
    <tbody>
      <tr><th scope="row">Colliers AI · 对话与知识库</th><td>
        <strong>{ai.queryGate === 'paused' ? '全局数据访问已暂停' : aiScope}{ai.paidPaused && ai.scope !== 'paused' ? ' · 付费调用已暂停' : ''}</strong>
        <small>仅真实管理员，仍需业务数据权限。{accessText(ai.access)}。</small>
      </td></tr>
      <tr><th scope="row">PPT Studio</th><td>
        <strong>{pitch.enabled ? '新版已开放' : '新版未开放'}</strong>
        <small>在职管理员默认可用，账号专项设置优先。其他角色暂无新版权限。{pitch.enabled && `${accessText(pitch.access)}。`}旧版{pitch.classicEnabled ? '已开放' : '未开放'}。</small>
      </td></tr>
      <tr><th scope="row">团队收藏与对客分享</th><td>
        <strong>{pitch.enabled ? `团队收藏 · ${accessText(pitch.teamAccess)}` : '新版未开放'}</strong>
        <small>对客分享需具备项目访问及对客披露权限。</small>
      </td></tr>
      <tr><th scope="row">租约到期工作台</th><td>
        <strong>{leaseReview ? '已开放' : '未开放'}</strong><small>仅真实管理员。</small>
      </td></tr>
      <tr><th scope="row">楼宇实景图库</th><td>
        <strong>{{ inline: '页内预览已开放', link: '预览链接已开放', original: '仅开放原图查看' }[photoPreview]}</strong>
        <small>登录账号按楼宇和图片权限查看。</small>
      </td></tr>
      <tr><th scope="row">研究报告中心</th><td>
        <strong>向登录账号开放</strong><small>受限季报仅真实管理员可读。个人研报按归属权限查看。</small>
      </td></tr>
    </tbody>
  </table>;
}

export function AiReadinessOverview({ scope, revision, showModules }: { scope: ManagementScope; revision: number; showModules: boolean }) {
  const [data, setData] = useState<AiReadiness | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'denied' | 'unavailable'>('loading');

  useEffect(() => {
    let controller: AbortController | undefined;
    function refresh() {
      controller?.abort();
      setData(null);
      setStatus('loading');
      if (document.visibilityState !== 'visible') return;
      controller = new AbortController();
      const { signal } = controller;
      void requestAiReadiness(scope, signal).then(result => {
        if (signal.aborted) return;
        setData(result);
        setStatus('ready');
      }).catch(error => {
        if (signal.aborted) return;
        setStatus(error instanceof ManagementError && error.reason === 'denied' ? 'denied' : 'unavailable');
      });
    }
    refresh();
    document.addEventListener('visibilitychange', refresh);
    return () => {
      controller?.abort();
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [scope, revision]);

  const model = data?.model;
  const deep = model?.deep;
  const deepLabel = deep?.state === 'ready' ? '已就绪'
    : deep?.state === 'fallback' ? '已回退常规档' : '未启用';
  return <div className="cc-readiness">
    <section aria-labelledby="cc-model-readiness">
      <h2 id="cc-model-readiness">AI 能力就绪体检</h2>
      {!model ? <p role="status">{status === 'denied' ? '仅真实管理员可以查看运行状态。'
        : status === 'unavailable' ? '暂时无法核对运行状态，请刷新。' : '正在核对运行状态…'}</p>
        : <dl className="cc-readiness-strip">
          <div><dt>常规对话</dt><dd>{chatLabel[model.chat.tier]}</dd></div>
          <div><dt>DeepSeek Pro 深度推理</dt><dd>{deepLabel}</dd>{deep?.reason && <dd className="cc-readiness-detail">{deepReason[deep.reason]}</dd>}</div>
          <div><dt>截图识图与 PPT 视觉体检</dt><dd>{visionLabel[model.vision]}</dd></div>
          <div><dt>知识库检索</dt><dd>{knowledgeLabel[model.knowledge]}</dd>{model.knowledge === 'local' &&
            <dd className="cc-readiness-detail">含本地特征匹配</dd>}</div>
        </dl>}
    </section>
    {data && showModules && <section aria-labelledby="cc-module-overview">
      <h2 id="cc-module-overview">全站功能开放状态总览</h2>
      <ModuleTable modules={data.modules} />
    </section>}
  </div>;
}
