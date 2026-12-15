import { CatalogImage } from '@/src/components/ui/MediaLibraryImage';
import type { MediaCategory } from '@/src/lib/media-library/catalog';
import { ArrowUpRight, ChevronDown, ListFilter } from 'lucide-react';
import type { PitchDraftContent } from '@/src/lib/pitch-v2/draft-store';
import { pitchPresets, type PitchPresetId } from '@/src/lib/pitch-v2/sample-deck';
import type { PitchScenario } from '@/src/lib/pitch-v2/scenarios';
import { scenarioNames } from './labels';
import styles from './workbench.module.css';

const exampleBriefs: Partial<Record<PitchScenario, string>> = {
  'site-selection': '为北京外企律所制作选址方案，优先 CBD 和望京，约 1,500 ㎡。给管理层比较全租期成本、员工通勤与谈判空间。',
  'executive-report': '做一份部门季度汇报，给区域管理层看。讲清本季成果、交付风险和下季度需要拍板的资源申请。',
  'general-business': '# 校园招聘方案\n面向校招项目组\n\n## 招聘安排\n- 启动宣讲与岗位发布\n- 统一面试与录用流程\n\n## 面试分工\n- 招聘组：安排候选人沟通\n- 业务组：负责岗位面试',
};

const sceneCategories: Partial<Record<PitchScenario, MediaCategory>> = {
  'site-selection': 'beijing-submarkets', 'single-building': 'architecture-details',
  'landlord-leasing': 'workplace-interior', 'quarterly-brief': 'cover-hero',
  'executive-report': 'corporate-business', 'project-review': 'functional-general',
};

export function ScenarioChooser({ scenario, disabled, hasSource, hasInput, onChange, onPreset }: {
  scenario?: PitchScenario;
  disabled: boolean;
  hasSource?: boolean;
  hasInput: boolean;
  onChange: (patch: Partial<PitchDraftContent>) => void;
  onPreset: (preset: PitchPresetId) => void;
}) {
  const presets = scenario ? pitchPresets.filter(preset => preset.scenario === scenario) : [];
  const example = scenario && exampleBriefs[scenario];

  return <details className={styles.choicePanel}>
    <summary>
      <span><ListFilter size={17} aria-hidden="true" />场景与示例</span>
      <span className={styles.choiceSummary}>{scenario ? scenarioNames[scenario] : '自动识别'}<ChevronDown size={17} aria-hidden="true" /></span>
    </summary>
    <div className={styles.choiceBody}>
      <label className={styles.sceneSelect}>场景
        <select aria-label="场景" value={scenario ?? ''} disabled={disabled}
          onChange={event => onChange({ selectedScenario: (event.target.value || undefined) as PitchScenario | undefined })}>
          <option value="">自动识别</option>
          {Object.entries(scenarioNames).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
      {scenario && <CatalogImage query={{ module: 'ppt-studio', category: sceneCategories[scenario] ?? 'cover-hero',
        scenario, slideUse: 'banner', aspect: '21:9' }} fallbackSrc="/pitch-studio/cover-cbd-dawn.webp"
        className={styles.sceneImage} alt="" width={720} height={220} />}
      {!hasSource && (example && !hasInput || presets.length > 0) && <div className={styles.sceneExamples}>
        {example && !hasInput && <button type="button" className={styles.textAction} disabled={disabled}
          onClick={() => onChange({ prompt: example })}>填入示例需求</button>}
        {presets.map(preset => <button type="button" key={preset.id} disabled={disabled} className={styles.sceneExample}
          onClick={() => onPreset(preset.id)}><span>{preset.title}<small>{preset.description}</small></span><ArrowUpRight size={16} aria-hidden="true" /></button>)}
      </div>}
    </div>
  </details>;
}
