import { additionalFiles, aptGet } from '@trigger.dev/build/extensions/core';
import { defineConfig } from '@trigger.dev/sdk';

const project = process.env.TRIGGER_PROJECT_REF;
if (!project) throw new Error('Set TRIGGER_PROJECT_REF for the target Trigger.dev environment.');
export default defineConfig({ project, dirs: ['./trigger'], runtime: 'node-24', maxDuration: 90,
  build: { extensions: [
    aptGet({ packages: ['chromium', 'fonts-noto-cjk'] }),
    additionalFiles({ files: ['public/pitch-studio/**/*.webp', 'public/brand/colliers/**/*'] }),
  ] },
});
