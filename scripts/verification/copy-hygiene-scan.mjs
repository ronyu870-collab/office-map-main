import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const forbidden = /带教人|入职第一周|查看蓝图|精准保密保护|原稿直排|受控不披露|无共同有效样本|试用版|内部试用|仅管理员可见|云端版本已核验|SHA-256|源版本|证据编号|数据库写入|动态构图|协议|(?:^|[^a-f0-9])[a-f0-9]{32,64}(?![a-f0-9])|左右滑动查看|轻点高亮|Enter 发送|Shift\+Enter 换行/gi;
const out = process.env.COPY_HYGIENE_DIR || '/tmp/colliers-overhaul-state/phase26-benchmarks';
const roots = ['src/app','src/components','src/features'];
export function scan() {
  let files = 0;
  const matches = [];
  function visit(path) {
    for (const item of readdirSync(path, { withFileTypes: true })) {
      const file = join(path, item.name);
      if (item.isDirectory()) {
        if (!['admin','__tests__','__fixtures__'].includes(item.name) && file !== 'src/components/intelligence/audit') visit(file);
      } else if (/\.(?:[cm]?[jt]sx?|json|mdx?|css)$/.test(file) && !/\.(test|spec)\./.test(file)) {
        files++;
        readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
          for (const hit of line.matchAll(forbidden)) matches.push({ file, line: i + 1, term: hit[0] });
        });
      }
    }
  }
  roots.forEach(visit);
  return { roots, files, count: matches.length, matches };
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const result = scan();
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'copy-hygiene.json'), JSON.stringify(result, null, 2));
  console.log(result);
  if (result.count || !result.files) process.exitCode = 1;
}
