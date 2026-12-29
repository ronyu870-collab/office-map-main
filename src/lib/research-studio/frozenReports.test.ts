// @vitest-environment node
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import nextConfig from '../../../next.config';

// 冻结 ae0a40e7 的文件字节及目录名录。#487 的模拟权限和独立草稿改动早于 #490 合入，
// 仅对应的三个文件按 #487 原提交 550b197f 固定。浅检出也能检测新增、删除和改名。
const frozen = [
  ['private/quarterly-research', '4c48e8debe19bd82fca8c37582664faafc20022efe5a4d06702e51c5b8b88dff'],
  ['scripts/quarterly-research', 'd890502f2f8565d19ea5652a9fa184fc637be07e4a3257f429a1753234717c27'],
  ['src/app/quarterly-research/QuarterlyResearch.tsx', 'eddc989457b3e5fbdd09936677e23fb40a8579eb829b151d8b42620cfe123cf0'],
  ['src/app/quarterly-research/research.module.css', '0ba54ec8870d8055793c7f6c0c4370e16d6b3c8ba9ba31a6f95d589e13787bbf'],
  ['src/app/quarterly-research/readingInstrumentation.ts', '013f24d2f1e585138872a4d187417130aec59354fb391f23737466ce3b01a3ba'],
  ['src/app/quarterly-research/useReadingParam.ts', 'c88cd4ab2008a0f3ad57ad8af79a6aba3f72f650bd7b606caef9cc673c459706'],
  ['src/app/quarterly-research/compare', '64f30444d2f709d6646f4ab85caba386205b97f2755e6fd23225ed010fb024d4'],
  ['src/app/quarterly-research/v2', '3b31f16a4c399f89ee5784e795e7694f889b4310100fdb37437e1ece3dff235d'],
  ['src/app/occupier-insights/reportContent.ts', '13c7994ae2c83068f4d3c67a9b71903ae13b86861762ad12736f494203eb36e5'],
  ['src/app/occupier-insights/v2', 'd0c8ac1b9d02f004c5b21ca9e057d7af1ea1ab51c5061a130d9f04b59f862a73'],
  ['src/app/api/quarterly-research/route.ts', 'fb4d8d9743d6cc33b516cb61c4a1a40b45c2e302563128154b622c71dc65a80e'],
  ['src/app/api/quarterly-research/v2/route.ts', '1a2b9518f79a641877df6486fffcdc5c825a5cc720124750d4bf71b0de76f087'],
  ['src/app/api/admin/quarterly-reports/route.ts', 'dd63757e194f54ec1a6c3f2c3785f78defa9618996fa42212bb9c6687a91c67c'],
  ['src/lib/quarterly-research/flagshipAdapter.ts', '2cf0d0e448b3abfbc50c6405a84f9beffa76f0b411b078b15d5d66cbcf4ae6e0'],
  ['src/lib/quarterly-research/flagshipTypes.ts', '3a79e04ecbb41845c3dd0b93fdcfebed7b469d00082241c4f9004199cbdbd517'],
  ['src/lib/quarterly-research/formatVacancyChange.ts', '3a6d8388390ab69969da4273c7b1f40a9b504d9ef7a0f3abae5b16d053a530b7'],
  ['src/lib/quarterly-research/dynamicPublications.ts', '3dea017652958415b6323a3ffc82b46f1e532ba163dd287006cb1dfebce92b86'],
  ['src/components/research-studio/ReportChrome.tsx', 'dc30366521cbe549fe7024abbadfcaaad358e04e43b0a810b0e913a3da6bb251'],
  ['src/components/research-studio/ReportChrome.module.css', '8f1be62aa7835d817c378a3517ca966ed4b6daa67e68430ba74361e8f7081fab'],
  ['src/lib/research-studio/tokens.css', '512db4655c17dfb96f48e82703dbfeaf69b4066c612ab57edb8972f162752dbb'],
  ['src/lib/research-studio/contract.ts', 'ef8f271050f75f9f3e5a99342612b82ddc45d1a86d79aa318a2e644087862f21'],
] as const;

function sha256(data: string | Buffer) {
  return createHash('sha256').update(data).digest('hex');
}

function digest(path: string): string {
  const stat = lstatSync(path);
  if (stat.isFile()) {
    const bytes = readFileSync(path);
    // Unwrap only the exact audit decorator on these three routes. The original
    // source digests below still pin every byte of the handlers and payloads.
    const entry = /^src\/app\/api\/(quarterly-research(?:\/v2)?|admin\/quarterly-reports)\/route\.ts$/.exec(path)?.[1];
    if (!entry) return sha256(bytes);
    const handler = bytes.toString('utf8')
      .replace(/^import \{ withAuditOutcome \} from '@\/src\/lib\/audit\/routeOutcome';\n/, '')
      .replace(/export const (GET|POST|PATCH) = withAuditOutcome\('([^']+)', (async )?function (\(request: (?:Next)?Request\) \{(?: return serve\(request\); |\n[\s\S]*?\n)\})\);(?=\n)/g,
        (whole, method, name, asyncPrefix, body) => name === entry ? `export ${asyncPrefix ?? ''}function ${method}${body}` : whole);
    return sha256(handler);
  }
  if (!stat.isDirectory()) throw new Error('冻结目录中出现非普通文件');
  const tree = readdirSync(path).sort().map(name => [name, digest(join(path, name))]);
  return sha256(JSON.stringify(tree));
}

describe('P0-A 旧版冻结基线', () => {
  it.each(frozen)('保持 %s 不变', (path, baseline) => {
    expect(digest(path)).toBe(baseline);
  });

  it.each([
    ['/quarterly-research', '/quarterly-research/compare?reader=classic'],
    ['/occupier-insights', '/occupier-insights/v2'],
  ])('保留 %s 的原有临时重定向', async (source, destination) => {
    const redirects = await nextConfig.redirects?.();
    expect(redirects?.filter(rule => rule.source === source)).toEqual([
      { source, destination, permanent: false },
    ]);
  });

  it('旧版季报与新版两个接口均包含原始季报资源', () => {
    const includes = nextConfig.outputFileTracingIncludes;
    for (const path of ['/api/quarterly-research/v2', '/api/quarterly-research/v3', '/api/quarterly-research/v3/history']) {
      expect(includes?.[path]).toEqual(expect.arrayContaining([
        './private/quarterly-research/*.html',
        './private/quarterly-research/source/*/季度内容包/*.json',
        './private/quarterly-research/source/*/季度内容包/demo.js',
        './private/quarterly-research/source/*/季度内容包/maps.js',
      ]));
    }
  });
});
