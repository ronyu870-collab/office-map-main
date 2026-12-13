// Run from the repository root. Requires Poppler's pdftoppm.
import { execFileSync } from 'node:child_process';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';

const output = await mkdtemp(join(tmpdir(), 'pitch-theme-previews-'));
try {
  execFileSync('node_modules/.bin/vitest', ['run', 'src/lib/pitch-v2/__tests__/theme-system.test.ts'], {
    env: { ...process.env, PITCH_THEME_OUTPUT: output, PITCH_PREVIEWS_ONLY: '1' }, stdio: 'inherit',
  });
  const pdfs = (await readdir(output)).filter(file => file.endsWith('-preview.pdf'));
  if (pdfs.length !== 10) throw new Error('Expected ten rendered preview decks');
  for (const pdf of pdfs) {
    const theme = pdf.replace('-preview.pdf', '');
    const prefix = join(output, theme);
    execFileSync('pdftoppm', ['-png', '-scale-to', '1440', join(output, pdf), prefix]);
    for (const [i, role] of ['cover', 'body'].entries()) {
      await sharp(prefix + '-' + (i + 1) + '.png').webp({ quality: 91, smartSubsample: true })
        .toFile(join('public/pitch-studio/template-previews', theme + '-' + role + '.webp'));
    }
  }
} finally {
  await rm(output, { recursive: true, force: true });
}
