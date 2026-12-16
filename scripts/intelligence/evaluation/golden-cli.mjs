import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ledgerConfig, openGoldenMeter, planGolden, runGolden } from './golden-runner.mjs';
import { compareGolden, compareMarkdown, gateGolden, runMarkdown, summarizeGolden } from './golden-report.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const output = path.join(root, 'verification/ai-evaluation');
const [command, ...args] = process.argv.slice(2);
const supported = {
  'golden-plan': ['preset', 'routing', 'ceiling-cny'],
  'golden-offline': ['preset', 'version', 'variant', 'run-id'],
  'golden-live': ['preset', 'version', 'run-id', 'pricing-checked-at', 'candidate-instructions', 'routing', 'ceiling-cny'],
  'golden-compare': ['baseline', 'candidate', 'report-id'],
  'golden-gate': ['baseline', 'candidate', 'max-judge-drop'],
};

function flags() {
  const allowed = Object.hasOwn(supported, command) ? supported[command] : null;
  if (!allowed || args.length % 2) throw Error('INVALID_GOLDEN_ARGUMENTS');
  const result = {};
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i].startsWith('--') ? args[i].slice(2) : '';
    if (!allowed.includes(key) || Object.hasOwn(result, key) || !args[i + 1] || args[i + 1].startsWith('--')) throw Error('INVALID_GOLDEN_ARGUMENTS');
    result[key] = args[i + 1];
  }
  return result;
}

function name(value) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,69}$/.test(value)) throw Error('INVALID_GOLDEN_NAME');
  return value;
}

async function deliver(base, data, markdown) {
  await writeFile(base + '.json', JSON.stringify(data, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  await writeFile(base + '.md', markdown, { flag: 'wx', mode: 0o600 });
  for (const extension of ['md', 'json']) console.log(path.relative(root, base + '.' + extension));
}

export async function loadAdapter() {
  const { rolldown } = await import('rolldown');
  const local = path.join(output, 'bundles');
  await mkdir(local, { recursive: true });
  const file = path.join(local, randomUUID() + '.mjs');
  // This bundle runs only in Node. Resolve Next's server-only marker to its server entry.
  const bundle = await rolldown({ input: path.join(root, 'src/lib/intelligence/agent/deepseekAdapter.ts'),
    platform: 'node', external: ['zod'], resolve: { alias: {
      '@': root, 'server-only': path.join(root, 'node_modules/next/dist/compiled/server-only/empty.js'),
    } } });
  try {
    await bundle.write({ file, format: 'esm', codeSplitting: false });
    return (await import(pathToFileURL(file).href)).createDeepSeekAdapter();
  } finally {
    await bundle.close();
    await rm(file, { force: true });
  }
}

async function main() {
  const options = flags();
  const preset = options.preset ?? 'full';
  const runOptions = { routing: options.routing, ceilingCny: options['ceiling-cny'] };
  if (command === 'golden-plan') return console.log(JSON.stringify(planGolden(preset, runOptions), null, 2));
  await mkdir(output, { recursive: true });
  if (command === 'golden-compare' || command === 'golden-gate') {
    if (!options.baseline || !options.candidate) throw Error('GOLDEN_RUN_IDS_REQUIRED');
    const read = async id => JSON.parse(await readFile(id.endsWith('.json') ? path.resolve(id)
      : path.join(output, 'golden-' + name(id), 'run.json'), 'utf8'));
    const [before, after] = await Promise.all([read(options.baseline), read(options.candidate)]);
    if (command === 'golden-gate') {
      const threshold = options['max-judge-drop'];
      if (threshold !== undefined && !/^\d+(?:\.\d+)?$/.test(threshold)) throw Error('INVALID_GOLDEN_JUDGE_DROP');
      const gate = gateGolden(before, after, threshold === undefined ? undefined : Number(threshold));
      if (!gate.passed) {
        for (const reason of gate.reasons) console.error(`拦截 · ${reason}`);
        process.exitCode = 1;
      } else {
        console.log(`放行 · 通过题数 ${gate.baselinePassed} → ${gate.candidatePassed} · ${gate.comparableScores} 题裁判均分 ${gate.baselineMean.toFixed(2)} → ${gate.candidateMean.toFixed(2)} / 25`);
      }
      return;
    }
    const report = compareGolden(before, after);
    await deliver(path.join(output, 'golden-comparison-' + name(options['report-id'] ?? randomUUID())), report, compareMarkdown(report));
    return;
  }
  const offline = command === 'golden-offline';
  if (offline) planGolden(preset);
  const variant = options.variant ?? 'baseline';
  if (offline && !['baseline', 'candidate', 'patrol'].includes(variant)) throw Error('UNKNOWN_GOLDEN_SCRIPTED_VARIANT');
  const runId = name(options['run-id'] ?? randomUUID());
  const version = name(options.version ?? (offline ? variant : runId));
  const config = offline ? null : ledgerConfig(preset, runId, options['pricing-checked-at'], Date.now(), runOptions);
  if (!offline && (process.env.COLLIERS_EVAL_OFFLINE === '1' || !process.env.DEEPSEEK_API_KEY?.trim())) {
    throw Error('GOLDEN_LIVE_KEY_OR_NETWORK_MODE_UNAVAILABLE');
  }
  const instructions = options['candidate-instructions'] ? await readFile(options['candidate-instructions'], 'utf8') : '';
  if (Buffer.byteLength(instructions) > 4_096) throw Error('GOLDEN_CANDIDATE_INSTRUCTIONS_TOO_LARGE');
  const directory = path.join(output, 'golden-' + runId);
  await mkdir(directory, { mode: 0o700 });
  let meter;
  try {
    if (!offline) {
      process.env.DEEPSEEK_API_BASE_URL = 'https://api.deepseek.com';
      meter = openGoldenMeter(path.join(directory, 'budget.sqlite'), config, await loadAdapter());
    }
    const report = summarizeGolden(await runGolden({ preset, version, runId, meter, variant, instructions }));
    await deliver(path.join(directory, 'run'), report, runMarkdown(report));
    if (report.summary.ungraded > 0) process.exitCode = 1;
  } finally {
    meter?.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { await main(); }
  catch (error) {
    const errorCode = error instanceof Error && /^[A-Z_]{3,80}$/.test(error.message) ? error.message : 'GOLDEN_COMMAND_FAILED';
    console.error(errorCode);
    process.exitCode = 1;
  }
}
