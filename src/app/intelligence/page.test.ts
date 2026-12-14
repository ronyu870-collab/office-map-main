import { expect, it } from 'vitest';
import IntelligencePage from './page';

it('retires the standalone site selector without forwarding old client parameters', () => {
  expect(() => IntelligencePage()).toThrow(expect.objectContaining({
    digest: 'NEXT_REDIRECT;replace;/ai;307;',
  }));
});
