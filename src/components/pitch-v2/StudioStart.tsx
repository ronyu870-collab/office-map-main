import { Building2, Check, ChartNoAxesCombined, ChevronDown, MapPinned, PanelsTopLeft, Presentation, ArrowRight, Pencil, Archive, Copy } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { designSpec, themeIds } from '@/src/lib/shared-intelligence/design/spec';
import { pitchThemes } from '@/src/lib/pitch-v2/themes';
import type { PitchDraft, PitchDraftContent } from '@/src/lib/pitch-v2/draft-store';
import { MAX_PITCH_CANDIDATES, type OutlineBuildingCandidate, type PitchScenario } from '@/src/lib/pitch-v2/outline-types';
import { MAX_PITCH_BRIEF_LENGTH, cleanPitchText } from '@/src/lib/pitch-v2/intake';
import { materialExcerpt } from '@/src/lib/pitch-v2/material-excerpt';
import { extractBriefMaterial } from '@/src/lib/pitch-v2/brief-material';
import { coreScenario, coreScenarios } from '@/src/lib/pitch-v2/scenarios';
import { presentationPageFromSlide } from '@/src/lib/pitch-v2/presentation';
import { documentLanguage, markdownSource } from '@/src/lib/pitch-v2/markdown-deck';
import { pitchIntent } from '@/src/lib/pitch-v2/planner';
import { pitchRequest } from './client';
import { BriefAttachments, type OriginalAttachment } from './BriefAttachments';
import { SlideFrame } from './SlideFrame';
import { TemplatePageImage } from './TemplatePicker';
import { scenarioNames } from './labels';
import ui from './studio.module.css';

type Change = (patch: Partial<PitchDraftContent>) => void;
const icons = [MapPinned, Building2, ChartNoAxesCombined, Presentation];

function Properties({ ids, change }: { ids: string[]; change: Change }) {
  const [open, toggle] = useState(false);
  const [query, search] = useState('');
  const [rows, results] = useState<OutlineBuildingCandidate[]>([]);
  const [names, remember] = useState<Record<string,string>>({});
  const [notice, message] = useState('');
  useEffect(() => {
    if (!open || !query.trim()) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const { buildings } = await pitchRequest<{buildings: OutlineBuildingCandidate[]}>('buildings?q=' + encodeURIComponent(query.trim()), undefined, controller.signal);
        if (controller.signal.aborted) return;
        results(buildings);
        remember(old => ({ ...old, ...Object.fromEntries(buildings.map(row => [row.id, row.name])) }));
        message(buildings.length ? '' : '没有找到匹配楼宇');
      } catch { if (!controller.signal.aborted) message('楼宇库暂时无法读取，请重新搜索'); }
    }, 280);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [open, query]);
  function toggleId(id: string) {
    const next = ids.includes(id) ? ids.filter(key => key !== id) : [...ids, id];
    change({ pinnedBuildingIds: next.length ? next : undefined, commercialSources: true });
  }
  return <div className={ui.properties}>
    <button type="button" aria-expanded={open} onClick={() => toggle(!open)}><Building2 size={18}/>楼宇库{ids.length ? ' · 已选 ' + ids.length + ' 栋' : ''}</button>
    {open && <div>
      {ids.map((id,i) => <button type="button" key={id} onClick={() => toggleId(id)}>{names[id] ?? '已选楼宇 ' + (i+1)} ×</button>)}
      <input type="search" aria-label="搜索楼宇" placeholder="输入楼宇名称" value={query} onChange={e => { results([]); message(''); search(e.target.value); }}/>
      {notice && <p role="status">{notice}</p>}
      {rows.map(row => <label key={row.id}><input type="checkbox" checked={ids.includes(row.id)} disabled={!ids.includes(row.id) && ids.length >= MAX_PITCH_CANDIDATES}
        onChange={() => toggleId(row.id)}/>{row.name} · {row.submarket}</label>)}
    </div>}
  </div>;
}

export function StudioStart({ draft, scenario, change, reading, onReading, disabled, submit, cancel, stage, drafts, onDraft, children, sourceLabel, onProjects, onArchive, onOriginals }: {
  draft: PitchDraftContent; scenario: PitchScenario; change: Change; disabled: boolean; reading: boolean;
  onReading: (reading:boolean) => void; submit: () => void; cancel: () => void; stage: string | null;
  drafts: PitchDraft[]; onDraft: (action:'continue'|'delete'|'rename'|'copy', id:string) => void;
  onOriginals?: (all: NonNullable<PitchDraftContent['attachments']>, added: OriginalAttachment[]) => void;
  children: ReactNode; onArchive?: () => void; sourceLabel?: string; onProjects: () => void;
}) {
  const active = coreScenario(scenario);
  const office = active !== 'general-business';
  const faithful = draft.documentMode ? draft.documentMode === 'faithful' : Boolean(draft.attachments?.length || draft.prompt.length > 280);
  const prepared = useMemo(() => cleanPitchText(draft.prompt), [draft.prompt]);
  const redactions = [{ source: '演示需求', summary: prepared.redaction },
    ...draft.attachments?.map((file, index) => ({ source: `附件 ${index + 1}`, summary: file.redaction })) ?? []];
  const redactionCount = redactions.reduce((total, entry) => total + (entry.summary?.count ?? 0), 0);
  const intent = pitchIntent(draft.prompt);
  const document = !office && markdownSource(draft.prompt,(draft.attachments??[]).flatMap(({text,name})=>text?[{name,text}]:[]));
  const pages = draft.pageCount ?? (document ? 0 : intent.pageCount ?? 12);
  const selectedTheme = draft.themeId && themeIds.includes(draft.themeId) ? draft.themeId : themeIds[0];
  const selectedSpec = designSpec.themes[selectedTheme];
  return <div className={ui.start}>
    <h1 id="studio-start-heading" tabIndex={-1}>这次要做什么演示？</h1>
    <form onSubmit={event => { event.preventDefault(); submit(); }}>
      <fieldset disabled={disabled || !!stage}>
        <div className={ui.scenes} role="group" aria-label="场景">
          {coreScenarios.map((id,i) => {
            const Icon = icons[i];
            return <button key={id} type="button" aria-pressed={active === id}
              onClick={() => change({ selectedScenario:id, commercialSources:id !== 'general-business' })}>
              <Icon size={19}/>{scenarioNames[id]}</button>;
          })}
        </div>
        <div className={ui.composer}>
          <BriefAttachments guided onOriginals={onOriginals} attachments={draft.attachments} disabled={disabled || reading || !!stage}
            onReading={onReading} onChange={attachments => change({attachments})}
            issues={draft.attachmentIssues ?? []} onIssues={attachmentIssues => change({attachmentIssues})}>
            <textarea aria-label="演示需求" rows={4} value={draft.prompt} maxLength={MAX_PITCH_BRIEF_LENGTH}
              placeholder="写下需求，或粘贴微信聊天记录、文档原文…" onChange={e => change({ prompt:e.target.value })}
              onPaste={e => {
                const field = e.currentTarget;
                const value = e.clipboardData.getData('text');
                if (field.value.length + value.length - field.selectionEnd + field.selectionStart <= MAX_PITCH_BRIEF_LENGTH) return;
                e.preventDefault();
                const files = draft.attachments ?? [];
                if (files.length >= 6) { change({ attachmentIssues:['请先移除一份资料，再粘贴长文。'] }); return; }
                const safe = cleanPitchText(value);
                const text = materialExcerpt(safe.text);
                const id = crypto.randomUUID();
                const all = [...files, {id, name:'粘贴的长文', text, redaction:safe.redaction, material:extractBriefMaterial(value)}];
                if (!safe.redaction.count && !safe.privateMaterial && !safe.redactedContact) {
                  onOriginals?.(all, [{ id, file: new File([value], '粘贴的长文.txt', { type: 'text/plain' }) }]);
                }
                change({ attachments:all, attachmentIssues:text.length < safe.text.length ? ['长文已提取重点段落'] : [] });
              }}/>
          </BriefAttachments>
          <div className={ui.sources}>
            {office && <Properties ids={draft.pinnedBuildingIds ?? []} change={change}/>}
            <span>Word · PDF · Excel</span>
            {office && <span><Check size={15}/>正式季度数据</span>}
          </div>
      {redactionCount > 0 && <details>
        <summary><span>已遮蔽 {redactionCount} 处敏感信息</span></summary>
        <ul>{redactions.flatMap(({ source, summary }) => summary?.locations.map(({ kind, line, chapter, sheet }, index) =>
          <li key={source + index}>{source} · {sheet ? `工作表 ${sheet} · ` : ''}{chapter ? `第 ${chapter} 章 · ` : ''}第 {line} 行 ·
            {kind === 'credential' ? ' 凭据' : kind === 'contact' ? ' 个人信息' : ' 保密条款'}</li>) ?? [])}</ul>
      </details>}
          {document && <div className={ui.sources}>
            <label><input type="radio" checked={!faithful} onChange={()=>change({documentMode:'enrich'})}/> AI 深度策划与润色</label>
            <label><input type="radio" checked={faithful} onChange={()=>change({documentMode:'faithful'})}/> 保留原文排版</label>
          </div>}
          {sourceLabel && <p>{sourceLabel}</p>}
        </div>
        <div className={ui.settings}>
          <select aria-label="语言" value={draft.language ?? documentLanguage(draft.prompt || draft.attachments?.at(-1)?.text || '') ?? 'zh'} onChange={e => change({language:e.target.value as PitchDraftContent['language']})}>
            <option value="zh">中文</option><option value="en">英文</option><option value="bilingual">双语</option>
          </select>
          <select aria-label="页数" value={pages} onChange={e => change({pageCount:Number(e.target.value)||undefined})}>
          {document && <option value={0}>按原稿页数</option>}
            {[...new Set([8,10,12,15,...pages?[pages]:[]])].sort((a,b) => a-b).map(n => <option key={n} value={n}>{n} 页</option>)}
          </select>
          <span className={ui.activeThemePill}>
            <i style={{ background: selectedSpec.soft, borderColor: selectedSpec.accent }} aria-hidden="true" />
            {selectedSpec.name}
          </span>
          <button className={ui.primary} disabled={reading || !(draft.prompt.trim() || draft.attachments?.length || draft.pinnedBuildingIds?.length)}>
            {stage ?? (reading ? '正在读取…' : '生成大纲')}<ArrowRight size={17}/></button>
        </div>
        <section className={ui.themeGallery} aria-label="视觉风格与模板画廊">
          <div className={ui.themeGalleryHead}>
            <div>
              <strong>视觉模板</strong>
              <span>10 套商办画册与咨询配色体系</span>
            </div>
            <details className={ui.themeSampleDrawer}>
              <summary><PanelsTopLeft size={15} aria-hidden="true" />预览当前封面与正文样张<ChevronDown size={15} aria-hidden="true" /></summary>
              <div className={ui.themeSamplePair} aria-label={`${selectedSpec.name}封面与正文预览`}>
                <figure>
                  <TemplatePageImage theme={selectedTheme} page="cover" alt={`${selectedSpec.name}封面样张`} sizes="(max-width: 760px) 92vw, 44vw" />
                  <figcaption>封面版式 · {selectedSpec.name}</figcaption>
                </figure>
                <figure>
                  <TemplatePageImage theme={selectedTheme} page="body" alt={`${selectedSpec.name}正文样张`} sizes="(max-width: 760px) 92vw, 44vw" />
                  <figcaption>正文与数据表格</figcaption>
                </figure>
              </div>
            </details>
          </div>
          <div role="group" className={ui.themes} aria-label="主题">
            {themeIds.map(id => {
              const theme = designSpec.themes[id];
              const palette = pitchThemes[id];
              const activeTheme = selectedTheme === id;
              return <button type="button" key={id} title={theme.name} aria-label={theme.name} aria-pressed={activeTheme}
                className={ui.themeCard} onClick={() => change({ themeId: id })}>
                <span className={ui.themeThumb} aria-hidden="true">
                  <TemplatePageImage theme={id} page="cover" sizes="(max-width: 760px) 46vw, 220px" />
                </span>
                <span className={ui.themeCardMeta}>
                  <span className={ui.themeSwatches} aria-hidden="true">
                    {[palette.darkSurface, palette.soft, palette.accent].map((color, idx) =>
                      <i key={`${id}-${idx}`} style={{ background: color }} />)}
                  </span>
                  <span className={ui.themeCardName}>{theme.name}</span>
                  {activeTheme && <Check size={14} className={ui.themeCardCheck} aria-hidden="true" />}
                </span>
              </button>;
            })}
          </div>
        </section>
      </fieldset>
      {stage && <button type="button" onClick={cancel}>取消生成</button>}
      {children}
    </form>
    <div className={ui.recentHeading}>
      <h2>近期草稿</h2>
      <div className={ui.recentActions}>
        {onArchive && <button type="button" onClick={onArchive}>已归档草稿</button>}
        <Link href="/intelligence/pitch/shares">分享与看房预约</Link>
        <button type="button" onClick={onProjects}>已保存的客户项目</button>
      </div>
    </div>
    <div className={ui.recent}>
      {drafts.map(item => <article key={item.id}>
        <button type="button" aria-label={'继续编辑 '+item.title} onClick={() => onDraft('continue',item.id)}>
          <div className={ui.mini}>{item.deck?.slides.length ? <SlideFrame thumbnail page={presentationPageFromSlide(item.deck,0)}/> :
            <strong>{item.plan?.title ?? item.title}</strong>}</div>
          <strong>{item.title}</strong>
        </button>
        <div><span>{new Date(item.updatedAt).toLocaleDateString('zh-CN')}</span>
          {([['rename','重命名',Pencil],['copy','复制',Copy],['delete','归档',Archive]] as const).map(([key,label,Icon]) =>
            <button type="button" key={key} title={label} aria-label={label+' '+item.title} onClick={() => onDraft(key,item.id)}><Icon size={16}/></button>)}
        </div>
      </article>)}
    </div>
    {!drafts.length && <p>新演示会自动保存在这里。</p>}
  </div>;
}
