'use client';

import './proposalPrint.css';
import { ProposalBuildingPicker } from './ProposalBuildingPicker';
import { ExportReview } from '@/src/components/ExportReview';
import * as React from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, FileDown, Trash2 } from 'lucide-react';

import { WorkspaceShell } from '@/src/components/layout';
import { useAppSession } from '@/src/components/SessionProvider';
import { AppHeader, Button, LoadingState } from '@/src/components/ui';
import { COLLIERS_LOGO_DATA_URI } from '@/src/constants/brandAssets';
import { getImpersonationTargetUserId } from '@/src/services/impersonationHeaders';
import { isIntelligencePreviewEnabled } from '@/src/config/intelligencePreview';
import {
  getProposalDraftScope,
  moveProposalCandidate,
  PROPOSAL_DRAFT_EVENT,
  readProposalDraft,
  removeProposalCandidate,
  setProposalClientName,
  type ProposalDraft,
  type ProposalDraftScope,
} from '@/src/lib/intelligence/proposalDraft';
import {
  scoreProposalCandidate,
  type ProposalCandidateData,
} from '@/src/lib/intelligence/proposalScoring';
import { readProposalCandidates } from '@/src/services/intelligenceApi';
import type { AuthSessionResult } from '@/src/services/Auth';
import { logAction } from '@/src/utils/audit';

type LoadedCandidate = ProposalCandidateData & {
  address: string | null;
  developer: string | null;
  metroAccess: string | null;
  standardFloorArea: number | null;
  propertyManagement: string | null;
  completionDate: string | null;
  leedCertification: string | null;
  wellCertification: string | null;
  greenBuildingStandard: string | null;
};
type CandidateRead = { key: string; values: ReadonlyMap<string, LoadedCandidate>; error: string | null };

function formatNumber(value: number | null, digits = 0) {
  return value === null ? '—' : value.toLocaleString('zh-CN', { maximumFractionDigits: digits, minimumFractionDigits: digits });
}

function formatGrade(grade: string) {
  const normalized = grade.toUpperCase();
  if (normalized.includes('BP')) return '产业园区';
  if (normalized.includes('P')) return '超甲级';
  if (normalized.includes('A')) return '甲级';
  if (normalized.includes('B')) return '乙级';
  return grade || '—';
}

function EmptyProposal() {
  return (
    <div className="mx-auto flex min-h-[60vh] w-full max-w-[780px] items-center px-5 py-10">
      <div className="w-full rounded-[var(--cd-radius-lg)] border border-dashed border-[var(--cd-color-border-strong)] bg-white p-8 text-center">
        <div className="text-base font-semibold text-slate-900">还没有客户方案草稿</div>
        <p className="mx-auto mt-2 max-w-xl text-sm leading-6 text-slate-500">
          请先从业务智能输入客户需求，让系统生成真实候选项目，再选择 1–5 个项目生成方案。
        </p>
        <Link href="/intelligence" className="mt-5 inline-flex h-9 items-center gap-1.5 rounded-[var(--cd-radius-md)] bg-[var(--cd-color-brand)] px-4 text-sm font-medium text-white">
          返回业务智能 <ArrowRight size={14} aria-hidden="true" />
        </Link>
      </div>
    </div>
  );
}

export function ProposalWorkspace() {
  const router = useRouter();
  const { session, status } = useAppSession();
  React.useEffect(() => {
    if (status === 'unauthenticated') router.replace('/login');
  }, [router, status]);

  if (status !== 'authenticated' || !session) return <ProposalLoadingShell />;
  if (session.user.id !== session.session.user.id || getImpersonationTargetUserId() || !isIntelligencePreviewEnabled(session.role)) {
    return (
      <WorkspaceShell header={<AppHeader title="客户方案" homeHref="/intelligence" />}>
        <div className="mx-auto max-w-3xl px-6 py-12 text-sm text-slate-500">当前账号无法使用客户方案。</div>
      </WorkspaceShell>
    );
  }
  const scope = getProposalDraftScope(session);
  if (!scope) return <EmptyProposalShell />;
  return <ScopedProposalWorkspace key={scope} scope={scope} session={session} />;
}

function ProposalLoadingShell() {
  return (
    <WorkspaceShell header={<AppHeader title="客户方案" homeHref="/intelligence" />}>
      <div className="flex h-full items-center justify-center"><LoadingState rows={0} label="正在读取客户方案" /></div>
    </WorkspaceShell>
  );
}

function EmptyProposalShell() {
  return <WorkspaceShell header={<AppHeader title="客户方案" homeHref="/intelligence" />}><EmptyProposal /></WorkspaceShell>;
}

function ScopedProposalWorkspace({ scope, session }: { scope: ProposalDraftScope; session: AuthSessionResult }) {
  const router = useRouter();
  const [draft, setDraft] = React.useState<ProposalDraft | null>(null);
  const [draftReady, setDraftReady] = React.useState(false);
  const [clientName, setClientName] = React.useState('');
  const [pickerOpen, setPickerOpen] = React.useState(false);
  const [printReview, setPrintReview] = React.useState(false);
  const [read, setRead] = React.useState<CandidateRead | null>(null);

  React.useEffect(() => {
    const sync = () => {
      const next = readProposalDraft(scope);
      setDraft(next);
      setClientName(next?.clientName || '');
      setDraftReady(true);
    };
    sync();
    window.addEventListener(PROPOSAL_DRAFT_EVENT, sync);
    return () => window.removeEventListener(PROPOSAL_DRAFT_EVENT, sync);
  }, [scope]);

  const idsKey = draft?.items.length ? JSON.stringify([...new Set(draft.items.map(item => item.buildingId))].sort()) : '';
  // Presentation-only draft changes do not invalidate facts. Account, role,
  // token and simulated scope changes must never reuse a previous response.
  const reference = draft?.proposalReference;
  const accessToken = session.session.access_token;
  const readKey = idsKey && accessToken && reference ? JSON.stringify([accessToken, reference, idsKey]) : '';
  const currentRead = read?.key === readKey ? read : null;
  const loading = Boolean(readKey && !currentRead);
  const error = draft && !reference ? '这份草稿缺少可核验的季度引用。请返回业务智能重新生成选址或解析结果。' : currentRead?.error ?? null;
  const candidates = draft?.items.flatMap(item => {
    const candidate = currentRead?.values.get(item.buildingId);
    return candidate ? [{ ...candidate, name: candidate.name || item.buildingName }] : [];
  }) ?? [];

  React.useEffect(() => {
    if (!readKey || !reference) return;
    const controller = new AbortController();
    void readProposalCandidates(reference, JSON.parse(idsKey), accessToken, controller.signal).then(items => {
      if (controller.signal.aborted) return;
      const values = new Map<string, LoadedCandidate>(items.map(item => {
        const { metrics, brochure } = item;
        return [item.id, {
          ...item,
          metrics: { net_effective_rent: metrics.netEffectiveRentMonthly ?? null, asking_rent: metrics.askingRentMonthly ?? null,
            vacancy_rate: metrics.vacancyRate ?? null, management_fee: metrics.managementFee ?? null, total_area: metrics.totalArea ?? null },
          brochure: brochure ? { metro_access: brochure.metroAccess, leed_certification: brochure.leedCertification,
            well_certification: brochure.wellCertification, green_building_standard: brochure.greenBuildingStandard } : null,
          address: brochure?.address ?? null,
          developer: brochure?.developer ?? null,
          metroAccess: brochure?.metroAccess ?? null,
          standardFloorArea: brochure?.standardFloorArea ?? null,
          propertyManagement: brochure?.propertyManagement ?? null,
          completionDate: brochure?.completionDate?.slice(0, 10) ?? null,
          leedCertification: brochure?.leedCertification ?? null,
          wellCertification: brochure?.wellCertification ?? null,
          greenBuildingStandard: brochure?.greenBuildingStandard ?? null,
        }];
      }));
      setRead({ key: readKey, values, error: null });
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setRead({ key: readKey, values: new Map(),
        error: error instanceof Error ? error.message : '候选方案数据读取失败' });
    });
    return () => controller.abort();
  }, [accessToken, idsKey, readKey, reference]);

  if (!draftReady) return <ProposalLoadingShell />;
  if (!draft) return <EmptyProposalShell />;

  const appliedCapabilitySet = new Set(draft.requirement.appliedCapabilities);
  const evaluationCapabilitySet = new Set(draft.requirement.evaluationCapabilities);
  const scoringCapabilities = draft.requirement.capabilities.filter(item => evaluationCapabilitySet.has(item.key));
  const scored = candidates.map(candidate => ({
    candidate,
    score: scoreProposalCandidate(draft.requirement.parsed, scoringCapabilities, candidate),
  }));

  const requirementGroups = [
    { title: '匹配条件', items: scoringCapabilities },
    { title: '待确认', items: draft.requirement.capabilities.filter(item => !evaluationCapabilitySet.has(item.key)) },
  ];
  const firstPeriod = candidates[0]?.metricPeriod;
  const sharedPeriod = firstPeriod && candidates.length === draft.items.length
    && candidates.every(candidate => candidate.metricPeriod === firstPeriod) ? firstPeriod : null;
  const selectedCount = draft.items.length;
  const useAskingRent = draft.requirement.parsed.rent.basis === 'asking';

  return (
    <WorkspaceShell
      className="proposal-print"
      header={<AppHeader title="客户方案" homeHref="/intelligence" />}
    >
      <div className="mx-auto w-full max-w-[1200px] px-4 py-5 sm:px-6 sm:py-6 print:max-w-none print:px-0 print:py-0">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 print:hidden">
          <button type="button" onClick={() => { router.push('/intelligence'); }} className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-slate-700 hover:text-[var(--cd-color-brand)]">
            <ArrowLeft size={16} aria-hidden="true" /> 返回业务智能
          </button>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="secondary" onClick={() => setPickerOpen(true)}>添加候选楼宇</Button>
            <Button type="button" variant="secondary" onClick={() => setPrintReview(true)} disabled={loading || scored.length === 0 || scored.length !== selectedCount || Boolean(error)}>
              <FileDown size={14} aria-hidden="true" /> 打印 / 导出 PDF
            </Button>
          </div>
        </div>

        {pickerOpen && <ProposalBuildingPicker scope={scope} onClose={() => setPickerOpen(false)} />}
        {printReview && <ExportReview title="核对打印 / PDF"
          scope={`${clientName || '未填写客户'} · ${scored.length} 个候选，按当前顺序：${scored.map(item => item.candidate.name).join('、')}`}
          contents="包含需求、楼宇指标及数据期、单位、核验限制和来源。打开浏览器预览后可打印或另存 PDF；尽量保持同一候选项目的内容在一页内。"
          confirmLabel="打开打印预览" onClose={() => setPrintReview(false)} onConfirm={() => {
            if (loading || !scored.length || scored.length !== selectedCount || error) return;
            logAction(session.user?.email, 'EXPORT_REPORT', {
              report_name: clientName ? `客户候选方案 · ${clientName}` : '客户候选方案',
              report_type: 'intelligence_proposal',
              candidate_count: selectedCount,
              export_method: 'browser_print_pdf',
              target_name: clientName ? `客户候选方案 · ${clientName}` : '客户候选方案',
            });
            setPrintReview(false);
            window.setTimeout(() => window.print(), 0);
          }} />}

        <section className="rounded-[var(--cd-radius-lg)] border border-[var(--cd-color-border)] bg-white px-4 py-5 text-sm sm:px-8 sm:py-7 print:border-0 print:p-0">
          <header className="border-b border-slate-200 pb-6 print:break-after-avoid">
            <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
              <div className="relative h-9 w-[66px] overflow-hidden rounded-[var(--cd-radius-sm)] bg-[var(--cd-color-brand)] print:[print-color-adjust:exact]">
                <Image src={COLLIERS_LOGO_DATA_URI} alt="Colliers 高力国际" width={592} height={337} className="absolute left-1/2 top-1/2 h-[39px] w-auto max-w-none -translate-x-1/2 -translate-y-1/2" />
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-600">
                {sharedPeriod && <span>数据期 {sharedPeriod}</span>}
                <time suppressHydrationWarning>{new Date().toLocaleDateString('zh-CN')}</time>
              </div>
            </div>
            <div className="mt-5 flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h1 className="text-xl font-semibold text-slate-900 sm:text-2xl">北京办公室选址建议</h1>
              <span className="text-slate-600">候选方案</span>
            </div>
            {clientName.trim() && <p className="mt-2 hidden break-words font-semibold text-slate-900 print:block">{clientName.trim()}</p>}

            <div className="mt-5 grid items-start gap-x-8 gap-y-5 md:grid-cols-[240px_minmax(0,1fr)] print:mt-0 print:block">
              <div className="print:hidden">
                <label htmlFor="proposal-client-name" className="font-medium text-slate-700">客户 / 项目名称</label>
                <input
                  id="proposal-client-name"
                  value={clientName}
                  onChange={event => setClientName(event.target.value)}
                  onBlur={() => { const next = setProposalClientName(scope, clientName); if (next) setDraft(next); }}
                  maxLength={80}
                  placeholder="例如：XX科技有限公司"
                  className="mt-1 h-11 w-full rounded-[var(--cd-radius-md)] border border-slate-200 px-3 focus-visible:outline-2 focus-visible:outline-[var(--cd-color-brand)]"
                />
              </div>
              {draft.requirement.capabilities.length > 0 && (
                <section className="print:mt-4">
                  <h2 className="font-semibold text-slate-900">客户需求</h2>
                  {requirementGroups.map(({ title, items }) => items.length > 0 && (
                    <div key={title} className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1.5">
                      <h3 className="font-medium text-slate-600">{title}</h3>
                      <ul className="flex flex-wrap gap-1.5">
                        {items.map(item => (
                          <li key={item.key} className="rounded-[var(--cd-radius-sm)] bg-[var(--cd-color-surface-alt)] px-2 py-1 text-slate-700">
                            {item.label}：{item.value}{appliedCapabilitySet.has(item.key) ? ' · 已用于地图筛选' : ''}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </section>
              )}
            </div>
          </header>

          {error ? <div className="my-5 rounded-md border border-red-100 bg-red-50 px-3 py-2 text-sm text-red-600">{error}</div> : null}
          {loading ? <div className="py-12"><LoadingState rows={3} label="正在读取真实楼宇数据" /></div> : null}

          {!loading && selectedCount === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500">当前方案没有候选项目，请返回业务智能从推荐结果中选择楼宇。</div>
          ) : null}

          {!loading && scored.length > 0 ? (
            <div className="divide-y divide-slate-200">
              {scored.map(({ candidate, score }, index) => {
                const displayRent = useAskingRent ? candidate.metrics.asking_rent : candidate.metrics.net_effective_rent;
                const matchedKeys = new Set(score.checks.map(check => check.key));
                const projectFacts = [
                  ['开发商', candidate.developer],
                  ['物业管理', candidate.propertyManagement],
                  ['竣工日期', candidate.completionDate],
                  ['地铁', matchedKeys.has('metro') ? null : candidate.metroAccess],
                  ['LEED', matchedKeys.has('green') ? null : candidate.leedCertification],
                  ['WELL', matchedKeys.has('green') ? null : candidate.wellCertification],
                  ['绿色建筑标准', matchedKeys.has('green') ? null : candidate.greenBuildingStandard],
                ].filter(([, value]) => value?.trim());
                const location = [...new Set([candidate.district, candidate.submarket, candidate.address].filter(Boolean))].join(' · ');
                const metrics = [
                  [useAskingRent ? '报价租金' : '净有效租金', displayRent === null ? '—' : `${formatNumber(displayRent)} 元/㎡/月`],
                  ['空置率', candidate.metrics.vacancy_rate === null ? '—' : `${(candidate.metrics.vacancy_rate * 100).toFixed(1)}%`],
                  ['标准层面积', candidate.standardFloorArea === null ? '—' : `${formatNumber(candidate.standardFloorArea)} ㎡`],
                  ['物业费', candidate.metrics.management_fee === null ? '—' : `${formatNumber(candidate.metrics.management_fee, 1)} 元/㎡/月`],
                ];
                return (
                  <article key={candidate.id} className="py-6 sm:py-7 print:break-inside-avoid print:py-4">
                    <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
                      <div className="min-w-0">
                        <div className="flex items-baseline gap-2">
                          <span className="shrink-0 font-semibold tabular-nums text-[var(--cd-color-brand)]">{index + 1}.</span>
                          <h2 className="break-words text-xl font-semibold text-slate-900">{candidate.name}</h2>
                        </div>
                        <p className="mt-1.5 break-words text-slate-600">{[formatGrade(candidate.grade), location].filter(Boolean).join(' · ')}</p>
                        {!sharedPeriod && candidate.metricPeriod && <p className="mt-1 text-slate-600">数据期 {candidate.metricPeriod}</p>}
                      </div>
                      <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1 text-slate-600">
                        {score.score !== null && <span>匹配度 <strong className="font-semibold tabular-nums text-[var(--cd-color-brand)]">{score.score}/100</strong></span>}
                        <span>数据完整度 <strong className="font-semibold tabular-nums text-slate-900">{score.dataConfidence}%</strong></span>
                      </div>
                    </div>

                    <dl className="mt-4 grid grid-cols-2 gap-x-3 gap-y-3 rounded-[var(--cd-radius-md)] bg-[var(--cd-color-surface-alt)] px-3 py-3 sm:grid-cols-4 sm:px-4 print:grid-cols-4 print:border-y print:border-slate-200">
                      {metrics.map(([label, value]) => (
                        <div key={label} className="min-w-0">
                          <dt className="text-slate-600">{label}</dt>
                          <dd className="mt-1 break-words font-semibold tabular-nums text-slate-900">{value}</dd>
                        </div>
                      ))}
                    </dl>

                    {(score.checks.length > 0 || projectFacts.length > 0) && (
                      <div className="mt-4 grid gap-x-8 gap-y-4 sm:grid-cols-2 print:grid-cols-2">
                        {score.checks.length > 0 && (
                          <section>
                            <h3 className="font-semibold text-slate-900">需求匹配</h3>
                            <ul className="mt-2 space-y-1.5 text-slate-700">
                              {score.checks.map(check => {
                                const gradeUnavailable = check.key === 'grade' && !candidate.grade.trim();
                                const matched = check.passed && !gradeUnavailable;
                                const status = gradeUnavailable ? '待核验' : matched ? '匹配' : '未匹配';
                                return (
                                  <li key={check.key} className="break-words">
                                    <span className="font-medium">{check.label}</span>
                                    {' · '}<span className={matched ? 'text-emerald-700' : 'text-slate-600'}>{status}</span>
                                    {(check.key !== 'grade' && (check.key !== 'location' || !check.passed)) && ` · ${check.detail}`}
                                  </li>
                                );
                              })}
                            </ul>
                          </section>
                        )}
                        {projectFacts.length > 0 && (
                          <section>
                            <h3 className="font-semibold text-slate-900">项目亮点</h3>
                            <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5">
                              {projectFacts.map(([label, value]) => (
                                <React.Fragment key={label}>
                                  <dt className="text-slate-600">{label}</dt>
                                  <dd className="break-words text-slate-900">{value}</dd>
                                </React.Fragment>
                              ))}
                            </dl>
                          </section>
                        )}
                      </div>
                    )}

                    <div className="mt-4 flex items-center justify-end gap-1.5 print:hidden">
                      <Button type="button" disabled={index === 0} onClick={() => setDraft(moveProposalCandidate(scope, candidate.id, -1))} variant="ghost" size="sm"><ArrowUp size={16} strokeWidth={1.75} aria-hidden="true" />上移</Button>
                      <Button type="button" disabled={index === scored.length - 1} onClick={() => setDraft(moveProposalCandidate(scope, candidate.id, 1))} variant="ghost" size="sm"><ArrowDown size={16} strokeWidth={1.75} aria-hidden="true" />下移</Button>
                      <Button type="button" onClick={() => setDraft(removeProposalCandidate(scope, candidate.id))} variant="ghost" size="sm" className="text-[var(--cd-color-danger)]"><Trash2 size={16} strokeWidth={1.75} aria-hidden="true" />移除</Button>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : null}

          <footer className="border-t border-slate-200 pt-4 leading-6 text-slate-600">
            租金、空置率及物业费为季度市场数据，标准层面积及配套摘自楼书资料，具体可租单元、报价及交付日期以顾问核验与业主最终确认为准。
          </footer>
        </section>
      </div>
    </WorkspaceShell>
  );
}
