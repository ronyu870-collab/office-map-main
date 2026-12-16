#!/usr/bin/env bash
# Hosted Ubuntu also exposes Snap launchers. Prefer the installed Chrome ELF.
set -euo pipefail
[[ "${RUNNER_ENVIRONMENT:-}" == github-hosted && "${RUNNER_OS:-}" == Linux ]]
chrome=/opt/google/chrome/chrome
[[ -x "$chrome" ]] || chrome="$(command -v google-chrome)"
"$chrome" --version
if [[ -z "$(fc-list :lang=zh family)" ]]; then
  sudo apt-get update -qq
  sudo apt-get install -y --no-install-recommends fonts-noto-cjk
fi
[[ -n "$(fc-list :lang=zh family)" ]]

CHROME_EXECUTABLE_PATH="$chrome" node --input-type=module <<'JS'
import { appendFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch } from 'puppeteer-core';

let executablePath = process.env.CHROME_EXECUTABLE_PATH;
const args = ['--disable-background-networking', '--disable-dev-shm-usage'];
// WebSocket startup reports sandbox diagnostics that a closed CDP pipe loses.
try {
  const browser = await launch({ executablePath, headless: true, args });
  await browser.close();
} catch (error) {
  if (!/No usable sandbox|Failed to move to new namespace|SUID sandbox helper/i.test(error.message)) throw error;
  console.warn('Chrome sandbox unavailable on this disposable hosted runner. Using an isolated test launcher.');
  const wrapper = join(mkdtempSync(join(process.env.RUNNER_TEMP, 'test-chrome-')), 'chrome');
  if (!/^\/[\w./-]+$/.test(executablePath)) throw Error('Unexpected Chrome path');
  writeFileSync(wrapper, '#!/bin/sh\nexec ' + executablePath + ' --no-sandbox "$@"\n', { mode: 0o700 });
  executablePath = wrapper;
}
// Verify the actual pipe transport and printing before starting the test workers.
const browser = await launch({ executablePath, headless: true, pipe: true, args });
try {
  const page = await browser.newPage();
  await page.setContent('<p>办公租金</p>');
  if (Buffer.from(await page.pdf()).subarray(0, 5).toString() !== '%PDF-') throw Error('Invalid Chrome PDF');
  appendFileSync(process.env.GITHUB_OUTPUT, 'executable=' + executablePath + '\n');
} finally {
  await browser.close();
}
JS
