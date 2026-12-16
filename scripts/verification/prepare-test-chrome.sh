#!/usr/bin/env bash
# Hosted Ubuntu also exposes Snap launchers. Prefer the installed Chrome ELF.
set -euo pipefail
[[ "${RUNNER_ENVIRONMENT:-}" == github-hosted && "${RUNNER_OS:-}" == Linux ]]
chrome=/opt/google/chrome/chrome
[[ -x "$chrome" ]] || chrome="$(command -v google-chrome)"
"$chrome" --version

if ! /usr/bin/python3 -c 'import fontTools.ttLib' 2>/dev/null; then
  sudo apt-get update -qq
  sudo apt-get install -y --no-install-recommends python3-fonttools
fi

test_chrome_dir="$(mktemp -d "${RUNNER_TEMP:?}/test-chrome-XXXXXX")"
mkdir "$test_chrome_dir/fonts"
# Chromium can reverse-map a shared glyph to the radical instead of the Han character.
# Remove the radical mappings from a disposable copy of the bundled TrueType face.
/usr/bin/python3 - "$test_chrome_dir/fonts/ColliersCIChinese.ttf" <<'PY'
import sys
from fontTools.ttLib import TTFont

with TTFont("private/chart-fonts/NotoSansSC-PdfRegular.ttf") as font:
    for table in font["cmap"].tables:
        if table.isUnicode():
            table.cmap = {codepoint: glyph for codepoint, glyph in table.cmap.items()
                          if not 0x2E80 <= codepoint <= 0x2FDF}
    names = {1: "Colliers CI Chinese", 3: "Colliers CI Chinese Regular",
             4: "Colliers CI Chinese Regular", 6: "ColliersCIChinese-Regular",
             16: "Colliers CI Chinese", 25: "ColliersCIChinese"}
    for record in font["name"].names:
        if record.nameID in names:
            record.string = names[record.nameID]
    font.save(sys.argv[1])
PY
cp private/chart-fonts/PDF-FONT-LICENSE "$test_chrome_dir/fonts/"

# Scope the override to the test browser and preserve the runner's Latin fonts.
cat > "$test_chrome_dir/fonts.conf" <<'XML'
<?xml version="1.0"?>
<!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd">
<fontconfig>
  <include>/etc/fonts/fonts.conf</include>
  <dir prefix="relative">fonts</dir>
  <selectfont>
    <rejectfont>
      <glob>*/Noto*CJK*</glob>
      <pattern><patelt name="family"><string>Noto Sans SC</string></patelt></pattern>
    </rejectfont>
  </selectfont>
</fontconfig>
XML
font_match="$(FONTCONFIG_FILE="$test_chrome_dir/fonts.conf" fc-match -f '%{family} (%{fontformat})' 'sans-serif:lang=zh-cn')"
if [[ "$font_match" != 'Colliers CI Chinese (TrueType)' ]]; then
  printf 'Unexpected Chinese Chrome font: %s\n' "$font_match" >&2
  exit 1
fi

CHROME_EXECUTABLE_PATH="$chrome" TEST_CHROME_DIR="$test_chrome_dir" node --input-type=module <<'JS'
import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { launch } from 'puppeteer-core';

const chrome = process.env.CHROME_EXECUTABLE_PATH;
if (!/^\/[\w./-]+$/.test(chrome)) throw Error('Unexpected Chrome path');
const executablePath = join(process.env.TEST_CHROME_DIR, 'chrome');
function writeLauncher(sandboxOption = '') {
  writeFileSync(executablePath, '#!/bin/sh\nexport FONTCONFIG_FILE="$(dirname "$0")/fonts.conf"\nexec ' +
    chrome + sandboxOption + ' "$@"\n', { mode: 0o700 });
}
writeLauncher();
const args = ['--disable-background-networking', '--disable-dev-shm-usage'];
// WebSocket startup reports sandbox diagnostics that a closed CDP pipe loses.
try {
  const browser = await launch({ executablePath, headless: true, args });
  await browser.close();
} catch (error) {
  if (!/No usable sandbox|Failed to move to new namespace|SUID sandbox helper/i.test(error.message)) throw error;
  console.warn('Chrome sandbox unavailable on this disposable hosted runner. Using an isolated test launcher.');
  writeLauncher(' --no-sandbox');
}
// Verify the actual pipe transport and printing before starting the test workers.
const browser = await launch({ executablePath, headless: true, pipe: true, args });
try {
  const page = await browser.newPage();
  const sample = '演示页面华贸中心二期人民币';
  const pitchStyle = ` style='font:600 16px "Microsoft YaHei","PingFang SC",Calibri,Arial'`;
  for (const attributes of ['', pitchStyle]) {
    await page.setContent('<!doctype html><meta charset="utf-8"><p' + attributes + '>' + sample + '</p>');
    const task = getDocument({ data: await page.pdf(), useSystemFonts: false, useWorkerFetch: false });
    try {
      const pdf = await task.promise;
      const printedPage = await pdf.getPage(1);
      const content = await printedPage.getTextContent({ disableNormalization: true });
      const extracted = content.items.map(item => 'str' in item ? item.str : '').join('');
      if (!extracted.includes(sample) || /[\u2E80-\u2FDF]/u.test(extracted)) {
        throw Error('Chrome PDF lost exact Chinese text: ' + JSON.stringify(extracted));
      }
    } finally {
      await task.destroy();
    }
  }
  console.log('Chrome PDF preserved exact Chinese text in default and Pitch fonts.');
  appendFileSync(process.env.GITHUB_OUTPUT, 'executable=' + executablePath + '\n');
} finally {
  await browser.close();
}
JS
