import { execFileSync } from 'node:child_process';
import { writeFileSync, readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { evidence, load, record } from './phase08-runtime.mjs';

const { wysiwygPdf, findChrome } = load('../../src/lib/pdf/wysiwygPdf.ts');
const { pack } = JSON.parse(readFileSync('private/quarterly-research/source/2026Q3/季度内容包/q3.json', 'utf8'));
const markets = ['全市', 'CBD', '丽泽'].map(name => pack.metrics.find(m => m.area === name));
const bars = markets.map(({ area, rent }, i) => {
  const y = i * 52 + 12, width = Number(rent) * 2.1;
  return '<text x="0" y="' + (y + 17) + '">' + area + '</text><rect x="76" y="' + y + '" width="' + width
    + '" height="22" rx="4" fill="' + ['#87aaa9', '#28786f', '#a5bab4'][i] + '"/><text x="' + (90 + width)
    + '" y="' + (y + 17) + '">' + rent + '</text>';
}).join('');
const html = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><style>
@page{size:A4;margin:0}*{box-sizing:border-box}body{margin:0;background:#faf9f4;color:#203d41;font:17px/1.65 "PingFang SC","Noto Sans CJK SC",sans-serif}
main{padding:56px 62px 45px}header,footer{display:flex;justify-content:space-between;color:#316963}
header{padding-bottom:20px;border-bottom:2px solid #407975}h1{font-size:34px;margin:38px 0 8px}h2{font-size:20px;margin:36px 0 12px}
p{margin:6px 0}strong{color:#246760}svg{width:100%;height:160px;fill:#204442;font:17px "PingFang SC",sans-serif}
table{width:100%;border-collapse:collapse;text-align:right}td,th{padding:13px 8px;border-bottom:1px solid #c7d7d1}th{background:#e4eee8}td:first-child,th:first-child{text-align:left}
tr,svg{page-break-inside:avoid}footer{border-top:1px solid #a9c3bb;padding-top:15px;margin-top:46px;font-size:15px}
</style></head><body><main><header><b>Colliers &nbsp; 高力国际</b><span>Beijing Office &nbsp; / &nbsp; 2026 Q3</span></header>
<h1>北京甲级写字楼市场简报</h1><p><strong>集中供应推高空置压力，租户可争取更长免租期。</strong></p>
<p>本季净吸纳 15.1 万平方米，新增供应约 56.9 万平方米。全市空置率升至 19.8%，租金环比下降 4.1%。</p>
<h2>重点商圈租金　元 / 平方米 / 月</h2><svg viewBox="0 0 660 160">` + bars + `</svg>
<h2>候选楼宇对比　同一租赁需求下的报价示例</h2>
<table><thead><tr><th>候选楼宇</th><th>面积（㎡）</th><th>月租单价（元/㎡）</th><th>免租期</th></tr></thead>
<tbody><tr><td>CBD · A 座</td><td>2,000</td><td>228</td><td>3 个月</td></tr>
<tr><td>丽泽 · B 座</td><td>2,000</td><td>176</td><td>4 个月</td></tr></tbody></table>
<h2>谈判建议　Lease strategy</h2><p>优先核实丽泽的整层交付日期与机场通勤条件，再以两栋楼的全租期成本争取 CBD 业主让价。免租期内的物业费需单独确认。</p>
<footer><span>市场数据取自高力国际北京 2026 年第三季度研究包</span><span>01 / 01</span></footer></main></body></html>`;
writeFileSync(evidence + '/test-brief.html', html);
const file = evidence + '/test-brief.pdf';
const pdf = await wysiwygPdf(html, { adapter: 'local_chrome' });
writeFileSync(file, pdf);
const pages = Number(execFileSync('pdfinfo', [file], { encoding: 'utf8' }).match(/Pages:\s*(\d+)/)?.[1]);
const text = execFileSync('pdftotext', ['-layout', file, '-'], { encoding: 'utf8' });
writeFileSync(evidence + '/test-brief.txt', text);
execFileSync('pdftoppm', ['-png', '-r', '180', '-singlefile', '-f', '1', file, evidence + '/test-brief-page1']);
const readable = ['北京甲级写字楼市场简报', 'Colliers', '丽泽', 'Lease strategy', '01 / 01'].every(label => text.includes(label)) && !/[�\u0000]/u.test(text);
record('pdf-smoke', { chrome: await findChrome(), pages, bytes: pdf.length, readable, markets });
assert.ok(readable && pages === 1 && pdf.length > 10240);
