import { createJiti } from 'jiti';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const evidence = '/tmp/colliers-overhaul-state/phase08-evidence';
mkdirSync(evidence, { recursive: true });
export const load = createJiti(import.meta.url, { fsCache: false, alias: {
  '@': resolve('.'), 'server-only': resolve('node_modules/next/dist/compiled/server-only/empty.js'),
} });
export function record(name, values) {
  writeFileSync(evidence + '/' + name + '.json', JSON.stringify(values, null, 2) + '\n');
}
