'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileChartColumn,
  MapPinned,
  Sparkles,
} from 'lucide-react';

import { createIntelligenceMapHandoff } from '@/src/app/map/model/intelligenceMapHandoff';
import { WorkspaceShell } from '@/src/components/layout';
import { useAppSession } from '@/src/components/SessionProvider';
import { AppHeader, Button, LoadingState } from '@/src/components/ui';
import { getImpersonationTargetUserId } from '@/src/services/impersonationHeaders';
import { isIntelligencePreviewEnabled } from '@/src/config/intelligencePreview';
import type {
  RecommendationResponse,
  RecommendedBuilding,
} from '@/src/lib/intelligence/recommendationEngine';
import { beginProposalDraft, getProposalDraftScope, type ProposalDraftScope } from '@/src/lib/intelligence/proposalDraft';
import { recommendIntelligenceBuildings } from '@/src/services/intelligenceApi';

const EXAMPLES = [
  { label: '望京／酒仙桥 · 地铁便利', text: '望京或酒仙桥，800–1200㎡，预算7元以内，11月入住，优先甲级项目、地铁便利' },
  { label: 'CBD 甲级 · 预算控制', text: 'CBD，预算9元以内，只考虑甲级写字楼，地铁方便，优先LEED认证' },
  { label: '中关村 · 成本与物业', text: '中关村，500–800㎡，控制成本，优先交通便利和成熟物业管理' },
];

function formatGrade(grade: string) {
  const normalized = grade.toUpperCase();
  if (normalized.includes('BP')) return '产业园区';
  if (normalized.includes('P')) return '超甲级';
  if (normalized.includes('A')) return '甲级';
  if (normalized.includes('B')) return '乙级';
  return grade || '—';
}

function formatVacancy(value: number | null) {
  if (value === null) return '—';
  return `${(value * 100).toFixed(1)}%`;
}

function IntelligenceLoadingShell() {
  return (
    <WorkspaceShell header={<AppHeader title="AI 选址" homeHref="/" />}>
      <div className="flex h-full items-center justify-center px-6">
        <LoadingState rows={0} label="正在加载业务智能工作台" className="w-full max-w-sm" />
      </div>
    </WorkspaceShell>
  );
}

function PreviewUnavailable() {
  return (
    <WorkspaceShell header={<AppHeader title="AI 选址" homeHref="/" />}>
      <div className="mx-auto flex min-h-[65vh] w-full max-w-[780px] items-center px-5 py-10">
        <div className="w-full rounded-[var(--cd-radius-lg)] border border-[var(--cd-color-border)] bg-white p-7">
          <h1 className="text-lg font-semibold text-slate-900">选址顾问暂未开放</h1>
          <p className="mt-2 text-sm leading-6 text-slate-500">当前账号仍可从首页进入已开放的工作区。</p>
        </div>
      </div>
    </WorkspaceShell>
  );
}

function RecommendationCard({
  building,
  rank,
  selected,
  aiPreselected,
  expanded,
  onToggleSelected,
  onToggleExpanded,
}: {
  building: RecommendedBuilding;
  rank: number;
  selected: boolean;
  aiPreselected: boolean;
  expanded: boolean;
  onToggleSelected: () => void;
  onToggleExpanded: () => void;
}) {
  const visibleReasons = expanded ? building.reasons : building.reasons.slice(0, 2);
  // Availability and move-in limits already appear once in the plan's 待确认 section.
  const projectCautions = building.cautions.filter(caution => !(
    caution.includes('不代表当前有对应可租单元')
    || caution.startsWith('当前无实时可租单元面积')
    || caution.includes('入住需核验实时销控')
  ));
  return (
    <article className={`rounded-[var(--cd-radius-lg)] border bg-white text-sm transition ${selected ? 'border-[color:rgb(0_62_126_/_0.35)]' : 'border-[var(--cd-color-border)]'}`}>
      <div className="p-4 sm:p-5 lg:grid lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1fr)_minmax(0,1.25fr)] lg:items-start lg:gap-x-7 lg:gap-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3 lg:justify-start">
          <div className="min-w-0">
            <h3 className="break-words text-base font-semibold text-slate-900">{building.name}</h3>
            <p className="mt-1 text-slate-600">第 {rank} 名 · {formatGrade(building.grade)} · {building.district || '—'} · {building.submarket || '—'}</p>
            {building.brochure?.address && <p className="text-slate-600">{building.brochure.address}</p>}
          </div>
          <div className="shrink-0">
            <button
              type="button"
              onClick={onToggleSelected}
              aria-pressed={selected}
              className={`inline-flex min-h-11 items-center gap-1 sm:min-h-9 rounded-[var(--cd-radius-md)] border px-2.5 transition ${selected ? 'border-[var(--cd-color-brand)] bg-[var(--cd-color-brand)] text-white' : 'border-slate-200 bg-white text-slate-600 hover:border-[var(--cd-color-brand)] hover:text-[var(--cd-color-brand)]'}`}
            >
              {selected ? <Check size={13} aria-hidden="true" /> : null}
              {selected ? (aiPreselected ? 'AI 预选' : '已确认') : '加入方案'}
            </button>
          </div>
        </div>

        <div className="mt-3 space-y-1 border-y border-slate-100 py-3 text-slate-700 lg:row-span-2 lg:mt-0 lg:border-y-0 lg:border-l lg:py-0 lg:pl-5">
          <p>租金 · {building.rentDaily === null ? '—' : building.rentDaily.toFixed(1)} 元/㎡/天 · {building.rentBasisLabel || '—'}</p>
          <p>数据期间 · {building.metricPeriod || '—'} · 空置率 {formatVacancy(building.metrics.vacancyRate ?? null)}</p>
          <p>标准层面积 · {building.brochure?.standardFloorArea == null ? '—' : `${building.brochure.standardFloorArea.toLocaleString('zh-CN')}㎡`}</p>
          <p>地铁通达 · {building.brochure?.metroAccess || '—'}</p>
        </div>

        <div className="mt-4 lg:row-span-2 lg:mt-0">
          <div className="font-semibold text-slate-600">核心推荐理由</div>
          <div className="mt-2 grid gap-1.5">
            {visibleReasons.length > 0 ? visibleReasons.map(reason => (
              <div key={reason} className="flex items-start gap-2 leading-5 text-slate-600">
                <CheckCircle2 size={13} className="mt-0.5 shrink-0 text-emerald-600" aria-hidden="true" />
                <span>{reason}</span>
              </div>
            )) : <div className="text-slate-600">当前没有额外排序偏好，项目主要因满足硬条件进入候选。</div>}
          </div>
        </div>

        {expanded ? (
          <div className="mt-4 grid gap-4 border-t border-slate-100 pt-4 lg:col-span-full lg:row-start-3 lg:mt-0 lg:grid-cols-2">
            <div>
              <div className="font-semibold text-slate-600">评分构成</div>
              <p className="text-slate-600">{building.score === null ? '符合硬条件' : `综合匹配 ${building.score}/100`} · 数据完整度 {building.dataCompleteness}%</p>
              <div className="mt-2 space-y-2">
                {building.scoreBreakdown.length > 0 ? building.scoreBreakdown.map(factor => (
                  <div key={factor.key} className="rounded-md bg-slate-50 px-3 py-2">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-slate-700">{factor.label}</span>
                      <span className="tabular-nums text-slate-500">{Math.round(factor.score)} / {factor.max}</span>
                    </div>
                    <div className="mt-1 leading-4 text-slate-600">{factor.detail}</div>
                  </div>
                )) : <div className="text-slate-600">没有额外排序因子；仅按硬条件筛选和数据覆盖排序。</div>}
              </div>
            </div>
            {projectCautions.length > 0 && (
              <div>
                <div className="font-semibold text-slate-700">项目待确认事项</div>
                <div className="mt-2 space-y-1.5">
                  {projectCautions.map(caution => (
                    <div key={caution} className="flex items-start gap-2 leading-5 text-slate-700">
                      <AlertTriangle size={13} className="mt-0.5 shrink-0 text-amber-600" aria-hidden="true" />
                      <span>{caution.replaceAll('Broker', '顾问')}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : null}

        <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-slate-100 pt-3 lg:col-start-1 lg:row-start-2 lg:mt-0 lg:border-0 lg:pt-0">
          <button type="button" aria-expanded={expanded} onClick={onToggleExpanded} className="inline-flex min-h-11 items-center gap-1 text-slate-600 transition sm:min-h-8 hover:text-[var(--cd-color-brand)]">
            {expanded ? <ChevronUp size={13} aria-hidden="true" /> : <ChevronDown size={13} aria-hidden="true" />}
            {expanded ? '收起分析' : '展开分析'}
          </button>
          <Link
            href={`/compare?buildingId=${encodeURIComponent(building.id)}&name=${encodeURIComponent(building.name)}&returnTo=${encodeURIComponent('/intelligence')}`}
            className="inline-flex min-h-11 items-center text-[var(--cd-color-brand)] hover:underline sm:min-h-8"
          >
            查看详细参数 →
          </Link>
        </div>
      </div>
    </article>
  );
}

type RecommendationDraft = {
  requirement: string;
  submittedRequirement: string;
  response: RecommendationResponse | null;
  selectedIds: string[];
  aiPreselectedIds: string[];
  expandedIds: string[];
  showAll: boolean;
};

function readRecommendationDraft(key: string): RecommendationDraft | null {
  try {
    const draft = JSON.parse(sessionStorage.getItem(key) ?? 'null') as Partial<RecommendationDraft> | null;
    if (draft && typeof draft.requirement === 'string' && typeof draft.submittedRequirement === 'string'
      && typeof draft.showAll === 'boolean' && Array.isArray(draft.selectedIds)
      && Array.isArray(draft.aiPreselectedIds) && Array.isArray(draft.expandedIds)
      && (draft.response === null || Array.isArray(draft.response?.plan?.recommendations) && draft.response.meta)) {
      return draft as RecommendationDraft;
    }
  } catch { /* Storage may be unavailable or invalid. */ }
  return null;
}

export function IntelligenceRecommendationWorkspace() {
  const router = useRouter();
  const { session, status } = useAppSession();
  React.useEffect(() => {
    if (status === 'unauthenticated') router.replace('/login');
  }, [router, status]);

  if (status !== 'authenticated' || !session) return <IntelligenceLoadingShell />;
  if (session.user.id !== session.session.user.id || getImpersonationTargetUserId() || !isIntelligencePreviewEnabled(session.role)) return <PreviewUnavailable />;
  const draftScope = getProposalDraftScope(session);
  const key = `intelligence:recommendation:1:${JSON.stringify([session.user.id, session.role])}`;
  return <RecommendationForm key={key} storageKey={key} accessToken={session.session.access_token} draftScope={draftScope} />;
}

function RecommendationForm({ accessToken, draftScope, storageKey }: {
  accessToken: string; draftScope: ProposalDraftScope | null; storageKey: string;
}) {
  const router = useRouter();
  const [restored] = React.useState(() => readRecommendationDraft(storageKey));
  const [requirement, setRequirement] = React.useState(restored?.requirement ?? '');
  const [submittedRequirement, setSubmittedRequirement] = React.useState(restored?.submittedRequirement ?? '');
  const [response, setResponse] = React.useState(restored?.response ?? null);
  const [loading, setLoading] = React.useState(false);
  const [canceled, setCanceled] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [showAll, setShowAll] = React.useState(restored?.showAll ?? false);
  const [selectedIds, setSelectedIds] = React.useState(restored?.selectedIds ?? []);
  const [aiPreselectedIds, setAiPreselectedIds] = React.useState(() => new Set(restored?.aiPreselectedIds));
  const [expandedIds, setExpandedIds] = React.useState(() => new Set(restored?.expandedIds));
  const [selectionMessage, setSelectionMessage] = React.useState<string | null>(null);
  const active = React.useRef<AbortController | null>(null);

  React.useEffect(() => () => {
    active.current?.abort();
    active.current = null;
  }, []);

  React.useEffect(() => {
    const next: RecommendationDraft = {
      requirement, submittedRequirement, response, selectedIds, showAll,
      aiPreselectedIds: [...aiPreselectedIds], expandedIds: [...expandedIds],
    };
    try { sessionStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* Keep the in-memory workspace. */ }
  }, [storageKey, requirement, submittedRequirement, response, selectedIds, showAll, aiPreselectedIds, expandedIds]);

  const plan = response?.plan ?? null;
  const isDirty = Boolean(plan && requirement.trim() !== submittedRequirement);
  const stale = loading || isDirty;

  async function handleRecommend() {
    const input = requirement.trim();
    if (!accessToken || !input || active.current) return;
    const request = new AbortController();
    active.current = request;

    setLoading(true);
    setCanceled(false);
    setError(null);
    setSelectionMessage(null);
    try {
      const next = await recommendIntelligenceBuildings(input, accessToken, request.signal);
      if (active.current !== request) return;
      setResponse(next);
      setSubmittedRequirement(input);
      setShowAll(false);
      setExpandedIds(new Set());
      const initialSelection = next.plan.recommendations.slice(0, 5).map(item => item.id);
      setSelectedIds(initialSelection);
      setAiPreselectedIds(new Set(initialSelection));
    } catch (cause) {
      if (active.current === request) setError(cause instanceof Error ? cause.message : '推荐生成失败，请稍后重试。');
    } finally {
      if (active.current === request) {
        active.current = null;
        setLoading(false);
      }
    }
  }

  function cancelRecommendation() {
    const request = active.current;
    if (!request) return;
    active.current = null;
    request.abort();
    setLoading(false);
    setCanceled(true);
  }

  const visible = plan?.recommendations.slice(0, showAll ? response?.meta.returnedCount ?? 5 : 5) ?? [];
  const selectedBuildings = plan?.recommendations.filter(item => selectedIds.includes(item.id)) ?? [];
  const mapHandoff = plan ? createIntelligenceMapHandoff(plan.effectiveResult, selectedBuildings.map(item => item.id)) : null;
  const mapHref = mapHandoff?.selectionHref ?? (mapHandoff?.appliedCapabilities.length ? mapHandoff.href : undefined);

  function toggleSelected(buildingId: string) {
    setSelectionMessage(null);
    setAiPreselectedIds(previous => {
      const next = new Set(previous);
      next.delete(buildingId);
      return next;
    });
    setSelectedIds(previous => {
      if (previous.includes(buildingId)) return previous.filter(id => id !== buildingId);
      if (previous.length >= 5) {
        setSelectionMessage('客户方案最多保留 5 个项目；请先取消一个已选项目。');
        return previous;
      }
      return [...previous, buildingId];
    });
  }

  function toggleExpanded(buildingId: string) {
    setExpandedIds(previous => {
      const next = new Set(previous);
      if (next.has(buildingId)) next.delete(buildingId);
      else next.add(buildingId);
      return next;
    });
  }

  function prepareDraft(reportFailure = true) {
    if (!plan || !mapHandoff || stale || active.current) return false;
    const draft = draftScope && beginProposalDraft(draftScope, plan.effectiveResult, mapHandoff.appliedCapabilities, {
      candidates: selectedBuildings.map(item => ({ buildingId: item.id, buildingName: item.name })),
    });
    if (!draft) {
      if (reportFailure) setError('浏览器会话存储不可用，暂时无法创建客户方案。');
      return false;
    }
    return true;
  }

  return (
    <WorkspaceShell
      className="h-screen h-[100dvh] overflow-hidden bg-[var(--cd-color-canvas)]"
      header={
        <AppHeader
          title="AI 选址"
          homeHref="/"
          actions={
            <Link
              href="/research"
              className="inline-flex items-center gap-1.5 rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border-strong)] bg-[var(--cd-color-surface)] px-3 py-1.5 text-sm font-medium text-slate-700 hover:border-[var(--cd-color-brand)] hover:text-[var(--cd-color-brand)]"
            >
              <FileChartColumn size={14} aria-hidden="true" />
              研究报告中心
            </Link>
          }
        />
      }
    >
      <div className="h-full overflow-y-auto overscroll-contain">
        <div className={`mx-auto w-full px-4 pb-8 sm:px-6 ${plan ? 'max-w-[1200px] pt-6' : 'max-w-[800px] pt-12 sm:pt-[clamp(4rem,20dvh,18rem)]'}`}>
          <h1 className={`mb-4 flex items-center gap-2 font-semibold text-slate-900 ${plan ? 'text-xl' : 'text-2xl sm:mb-5 sm:justify-center'}`}>
            <Sparkles size={20} className="text-[var(--cd-color-brand)]" aria-hidden="true" />
            AI 选址顾问
          </h1>

          <section className="rounded-[var(--cd-radius-ai-composer)] border border-[var(--cd-color-border)] bg-white p-4 text-sm sm:p-5">
            <label htmlFor="site-requirement" className="font-semibold text-slate-900">客户需求</label>
            <textarea
              id="site-requirement"
              value={requirement}
              onChange={event => {
                setRequirement(event.target.value);
                setError(null);
              }}
              onKeyDown={event => {
                if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                  event.preventDefault();
                  void handleRecommend();
                }
              }}
              rows={plan ? 2 : 3}
              maxLength={1200}
              placeholder="例如：望京或酒仙桥，800–1200㎡，预算7元以内，11月入住，优先甲级项目、地铁便利。"
              className="mt-2 block w-full resize-y rounded-[var(--cd-radius-md)] bg-[var(--cd-color-surface-alt)] px-3 py-2.5 leading-6 text-slate-900 placeholder:text-slate-600 focus-visible:outline-2 focus-visible:outline-[var(--cd-color-brand)]"
            />
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-1.5">
                {EXAMPLES.map(example => (
                  <button
                    key={example.label}
                    type="button"
                    onClick={() => { setRequirement(example.text); setError(null); }}
                    className="min-h-11 rounded-full bg-[var(--cd-color-brand-soft)] px-3 text-[var(--cd-color-brand)] hover:bg-blue-100 focus-visible:outline-2 focus-visible:outline-[var(--cd-color-brand)] sm:min-h-9"
                  >
                    {example.label}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {loading && <Button variant="secondary" className="min-h-11 sm:min-h-0" onClick={cancelRecommendation}>取消推荐</Button>}
                <Button type="button" variant="primary" className="min-h-11 sm:min-h-0" disabled={!requirement.trim() || loading} onClick={() => void handleRecommend()}>
                  {loading ? '正在生成推荐…' : plan ? '重新推荐' : '开始推荐'} <ArrowRight size={14} aria-hidden="true" />
                </Button>
              </div>
            </div>
            {isDirty && !loading ? (
              <div className="mt-3 rounded-md border border-blue-100 bg-blue-50 px-3 py-2 text-xs text-blue-700">
                需求已修改，下方仍是上一轮结果。
              </div>
            ) : null}
            {error ? <div className="mt-3 rounded-md border border-red-100 bg-red-50 px-3 py-2.5 text-sm text-red-600" role="alert">{error}</div> : null}
            {loading && plan ? <p role="status" className="mt-3 text-sm text-slate-500">正在生成新推荐，下方仍是上一轮结果。</p> : null}
            {canceled ? <p role="status" className="mt-3 text-sm text-slate-500">已取消推荐，需求文字已保留。</p> : null}
          </section>

          {loading && !plan ? (
            <section className="mt-5 rounded-[var(--cd-radius-lg)] border border-[var(--cd-color-border)] bg-white p-6">
              <LoadingState rows={4} label="AI 正在理解需求，并从真实楼宇数据中生成候选项目" />
            </section>
          ) : null}

          {plan && response ? (
            <section className="mt-6 text-sm" aria-live="polite">
              <div className="border-b border-[var(--cd-color-border)] pb-4">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <div className="flex items-center gap-2">
                    <Building2 size={17} className="text-[var(--cd-color-brand)]" aria-hidden="true" />
                    <h2 className="text-xl font-semibold text-slate-900">AI 推荐候选</h2>
                  </div>
                  <p className="text-slate-600">
                    {response.meta.latestMetricPeriod && `数据截至 ${response.meta.latestMetricPeriod} · `}覆盖 {response.meta.universeCount} 个项目
                  </p>
                </div>

                {(plan.hardCriteria.length > 0 || plan.preferenceCriteria.length > 0 || plan.verificationRequired.length > 0) && (
                  <div className="mt-4 grid gap-x-8 gap-y-3 rounded-[var(--cd-radius-lg)] bg-white p-4 sm:p-5 lg:grid-cols-[repeat(auto-fit,minmax(0,1fr))]">
                    {[
                      { title: '筛选条件', items: plan.hardCriteria },
                      { title: '排序偏好', items: plan.preferenceCriteria },
                      { title: '待确认', items: plan.verificationRequired },
                    ].map(({ title, items }) => items.length > 0 && (
                      <section key={title}>
                        <h3 className="font-semibold text-slate-900">{title}</h3>
                        <ul className="mt-1.5 list-disc space-y-1 pl-5 text-slate-700">
                          {items.map(item => <li key={item}>{item}</li>)}
                        </ul>
                      </section>
                    ))}
                  </div>
                )}

                {plan.assumptions.length ? (
                  <details className="mt-3 leading-6 text-slate-700">
                    <summary className="w-fit cursor-pointer font-medium hover:text-[var(--cd-color-brand)]">口径说明</summary>
                    <p className="mt-1">{plan.assumptions.join(' ')}</p>
                  </details>
                ) : null}

                {plan.candidateCount === 0 ? (
                  <div className="mt-5 rounded-md border border-dashed border-slate-200 p-8 text-center">
                    <div className="text-sm font-semibold text-slate-800">暂无完全符合条件的楼宇</div>
                    {!plan.relaxationHints.length && <p className="mt-1 text-xs leading-5 text-slate-600">可放宽区域或预算重试。</p>}
                    {plan.relaxationHints.length ? (
                      <div className="mx-auto mt-4 max-w-2xl space-y-1.5 text-left text-xs leading-5 text-amber-700">
                        {plan.relaxationHints.map(item => <div key={item} className="rounded-md bg-amber-50 px-3 py-2">建议：{item}</div>)}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>

              {selectionMessage ? <div className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">{selectionMessage}</div> : null}

              {visible.length > 0 ? (
                <div className="mt-4 space-y-3">
                  {visible.map((building, index) => (
                    <RecommendationCard
                      key={building.id}
                      building={building}
                      rank={index + 1}
                      selected={selectedIds.includes(building.id)}
                      aiPreselected={selectedIds.includes(building.id) && aiPreselectedIds.has(building.id)}
                      expanded={expandedIds.has(building.id)}
                      onToggleSelected={() => toggleSelected(building.id)}
                      onToggleExpanded={() => toggleExpanded(building.id)}
                    />
                  ))}
                </div>
              ) : null}

              {plan.candidateCount > 5 && response.meta.returnedCount > 5 ? (
                <div className="mt-4 text-center">
                  <Button type="button" size="sm" variant="secondary" onClick={() => setShowAll(value => !value)}>
                    {showAll ? '收起候选' : `查看更多候选（已返回 ${response.meta.returnedCount} / 共 ${plan.candidateCount}）`}
                  </Button>
                </div>
              ) : null}
            </section>
          ) : null}

          {plan && plan.candidateCount > 0 ? (
            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-[var(--cd-radius-lg)] bg-[var(--cd-color-brand-soft)] px-4 py-3 sm:px-5">
              <div>
                <div className="text-sm font-semibold text-slate-900">方案候选 {selectedIds.length} / 5</div>
                {stale && <p role="status" className="mt-1 text-xs text-amber-700">
                  {loading ? '正在测算新需求，完成后可继续核验或生成方案。' : '需求已修改，重新推荐后可核验或生成方案。'}
                </p>}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  className="min-h-11 sm:min-h-9"
                  variant="secondary"
                  disabled={stale || !mapHref}
                  onClick={() => {
                    if (!mapHref || stale || active.current) return;
                    prepareDraft(false);
                    router.push(mapHref);
                  }}
                >
                  <MapPinned size={13} aria-hidden="true" /> {selectedBuildings.length ? `在地图核验 · ${selectedBuildings.length} 栋` : '按条件查看地图'}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  className="min-h-11 sm:min-h-9"
                  variant="primary"
                  disabled={stale || selectedBuildings.length === 0 || !mapHandoff}
                  onClick={() => {
                    if (!prepareDraft()) return;
                    router.push('/intelligence/proposal');
                  }}
                >
                  <FileChartColumn size={13} aria-hidden="true" /> 生成方案（{selectedIds.length}个）
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </WorkspaceShell>
  );
}
