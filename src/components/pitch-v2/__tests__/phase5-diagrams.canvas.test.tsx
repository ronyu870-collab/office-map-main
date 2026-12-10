import { readFile, writeFile } from 'node:fs/promises';
import { fireEvent, render, within } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { consultingDiagramPreview } from '@/src/lib/pitch-v2/consulting-diagram';
import { consultingDiagramVariants, type ConsultingDiagramKind } from '@/src/lib/pitch-v2/types';
import { SlideCanvas } from '../SlideCanvas';
import styles from '../pitch-v2.module.css';

const kinds = Object.keys(consultingDiagramVariants) as ConsultingDiagramKind[];
const renderSlide = (kind: ConsultingDiagramKind) => <SlideCanvas slide={consultingDiagramPreview(kind)}
  themeId="colliers-official" deckTitle="决策与交付" pageNumber={1} onChange={() => undefined} language="zh" />;

it.each(kinds)('renders editable %s text with matching geometry and narrow-layout content', kind => {
  const sample = consultingDiagramPreview(kind);
  const onChange = vi.fn();
  const stage = render(<SlideCanvas slide={sample} themeId="colliers-official" deckTitle="决策与交付" pageNumber={1}
    onChange={onChange} language="zh" />);
  const svg = stage.container.querySelector('svg');
  expect(svg?.querySelectorAll('line, rect, ellipse, polygon').length).toBeGreaterThan(0);
  const compact = stage.container.querySelector(`.${styles.diagramCompact}`)! as HTMLElement;
  expect(within(compact).getAllByRole('listitem')).toHaveLength(sample.diagram.nodes.length);
  const desktop = stage.container.querySelector(`.${styles.diagramArt}`)! as HTMLElement;
  const edit = within(desktop).getByLabelText('第 1 项说明');
  expect(edit).toHaveValue(sample.diagram.nodes[0].body);
  expect(within(compact).getByLabelText('第 1 项说明')).toHaveValue(sample.diagram.nodes[0].body);
  fireEvent.change(edit, { target: { value: '结合当前证据核对交付安排' } });
  expect(onChange).toHaveBeenCalledWith(expect.objectContaining({
    kind, diagram: expect.objectContaining({ nodes: expect.arrayContaining([
      { heading: sample.diagram.nodes[0].heading, body: '结合当前证据核对交付安排' },
    ]) }),
  }));
});

const exportDir = process.env.PITCH_PHASE5_DIAGRAM_ARTIFACT_DIR;
if (exportDir) it('writes the actual React and CSS output for responsive review', async () => {
  const css = await readFile('src/components/pitch-v2/pitch-v2.module.css', 'utf8');
  const compiled = css.replace(/\.([a-zA-Z][\w-]*)/g, (rule, name: string) => styles[name] ? `.${styles[name]}` : rule);
  const html = renderToStaticMarkup(<div className={styles.sheet}>{kinds.map(kind => <section key={kind}>{renderSlide(kind)}</section>)}</div>);
  await writeFile(`${exportDir}/diagrams.html`, `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>咨询图示</title><style>${compiled}
    html{background:#e5ecf2} body{margin:0;padding:clamp(8px,3vw,48px)} section{margin-block-end:16px}</style><body>${html}</body></html>`);
});
