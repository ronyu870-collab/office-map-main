import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

// Run only with the same local disposable PostgreSQL and Chrome prerequisites
// as supabase/tests/workspace-audit/run.mjs. Missing evidence cannot count as a pass.
assert(process.env.WORKSPACE_TEST_DISPOSABLE === 'yes' && process.env.WORKSPACE_TEST_CHROME,
  'Set up the disposable local database and WORKSPACE_TEST_CHROME first.');
const suites = {
  sync: 'src/lib/drafts/__tests__/syncEngine.test.ts',
  form: 'src/hooks/__tests__/useFormDraft.test.tsx',
  file: 'src/hooks/__tests__/p1Files.test.tsx',
  lease: 'src/app/lease-submission/__tests__/lease-close-protection.test.tsx',
  excel: 'src/components/admin/grid/__tests__/useXlsxImport.test.tsx',
  import: 'src/components/admin/quarterly-report/QuarterlyImportDialog.test.tsx',
  center: 'src/components/drafts/PersonalDraftCenter.test.tsx',
};
function run(args) {
  const result = spawnSync(process.execPath, args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    process.stderr.write(result.stderr.slice(-3000));
    throw Error('Verification failed in ' + args[0] + '. Run that suite separately for diagnostics.');
  }
  return result.stdout;
}
const checks = JSON.parse(run(['node_modules/vitest/vitest.mjs', '--run', '--maxWorkers=3',
  '--reporter=json', ...Object.values(suites)]));
assert.equal(checks.numFailedTests, 0);
assert.equal(checks.numPassedTests, checks.numTotalTests, 'Skipped or incomplete tests');
const passed = (suite, label) => checks.testResults.find(row => row.name === resolve(suites[suite]))
  ?.assertionResults.some(row => row.status === 'passed' && row.title.includes(label)) === true;
const integration = run(['supabase/tests/workspace-audit/run.mjs']).split('\n');
const verified = label => integration.some(line => line.startsWith('PASS: ') && line.includes(label));
const browsers = integration.filter(line => line.startsWith('browser P2 ')).map(line => JSON.parse(line.slice(11)).after);
const tracked = integration.filter(line => line.startsWith('browser tracked ')).map(line => JSON.parse(line.slice(16)));
assert(verified('Chrome anonymous booking digest-only'), 'Missing anonymous booking privacy checks');
const incident = [
  ['输入即刷新', passed('sync', '输入后立即卸载') && verified('immediate notice reload')],
  ['切后台被回收', passed('sync', '切后台时保活请求中断')],
  ['断网续传', passed('sync', 'online wakes an offline edit')],
  ['断网重开续传', passed('form', '离线重开后') && verified('Chrome IndexedDB reopen')],
  ['跨设备同步', verified('two browser profiles') && verified('second-device recovery')],
  ['同字段冲突保留双方副本', passed('sync', 'retains both copies') && passed('sync', '跨标签在 413 after') &&
    passed('sync', '跨标签在 413 before') && verified('conflict resolution against PostgreSQL')],
  ['多新增窗口隔离', passed('lease', '两笔新建独立保存') && passed('form', '正式编辑 ID 互相隔离')],
  ['管理员代改隔离', passed('form', '代改目标切换') && verified('consultant/operator attribution')],
  ['切账号隔离', passed('sync', 'keeps accounts separate') && verified('owner isolation')],
  ['登录过期续传', passed('sync', '登录过期时保留队列')],
  ['提交成功回包丢失，按回执核验', verified('committed response lost') && verified('replays the server ID exactly once')],
  ['提交中继续编辑', passed('form', '首笔上云未完成时继续输入') && passed('file', '新文件不被旧版回执移除')],
  ['误清空与弃稿恢复', verified('clear/discard/restore') && passed('sync', '同一轮离线编辑中误清空') &&
    passed('center', '找回 discarded 版本')],
  ['Excel 续传', passed('excel', '只续传未完成行') && passed('import', '复用原请求且不重复甲级')],
  ['图片中断恢复与告警', passed('file', '上传回执丢失后') && passed('file', '首次写本机暂时失败')],
  ['容量不足告警与导出', passed('sync', 'local export on quota failure')],
  ['草稿故障不影响浏览', ['home', 'mapList', 'expiries', 'notice'].every(name =>
    browsers.some(item => item.route === name && item.draft === 0) &&
    tracked.some(item => item.route === name && item.draft === 0 && item.audit === 1 && item.fcp > 0)) && verified('after a failed cloud read')],
  ['集中填报合并请求', passed('sync', '集中填报 24 份表单') && verified('BroadcastChannel single flight')],
  ['旧草稿升级', verified('lease legacy import') && passed('file', '升级前离线收藏')],
  ['自动保存百次不增加主审计', verified('100 quiet saves')],
];
assert.equal(incident.length, 20);
for (const [i, [name, ok]] of incident.entries()) {
  console.log(String(i + 1).padStart(2, '0'), ok ? 'PASS' : 'MISSING', name);
}
assert(incident.every(([, ok]) => ok), 'Missing or failed incident coverage');
console.log('20/20 incident scenarios passed. ' + checks.numPassedTests + ' behavioral tests, PostgreSQL and Chrome.');
