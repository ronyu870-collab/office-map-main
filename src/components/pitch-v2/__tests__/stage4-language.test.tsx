import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { createPitchPreset } from '@/src/lib/pitch-v2/sample-deck';
import { PitchStudioV2Preview } from '../PitchStudioV2Preview';

afterEach(cleanup);

it.each(['en', 'bilingual'] as const)('新版编辑画布原生显示 %s 品牌、推进路线和图表', language => {
  const { deck } = createPitchPreset('law-firm', language);
  render(<PitchStudioV2Preview initialDeck={deck} />);
  const cover = screen.getByRole('article');
  expect(cover).toHaveAttribute('lang', language === 'en' ? 'en' : 'zh-CN');
  expect(within(cover).getByText(language === 'en' ? 'Colliers' : '高力国际 / Colliers')).toBeVisible();
  const directory = screen.getByRole('navigation', { name: '切换页面' });
  fireEvent.click(within(directory).getAllByRole('button', { name: /Advance CP Center/ })[0]);
  expect(within(screen.getByRole('article')).getByText(language === 'en' ? 'Next steps' : '推进路线 / Next steps')).toBeVisible();
});
