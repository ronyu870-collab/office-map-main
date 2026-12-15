import { JSDOM } from 'jsdom';
import JSZip from 'jszip';
import { forbidden } from './copy-hygiene-scan.mjs';

export const jargon = new RegExp(
  forbidden.source + '|形成取舍|带看核验|精准赋能|闭环抓手|协同赋能|颗粒度|方法论沉淀|仅供内部|\\bV2\\b',
  'i',
);
export const emptyCopy =
  /数据待核验|请看下表|图表数据待核对|本页未生成|Pending confirmation|Chart data unavailable|Slide failed|Supporting information|\uFFFD|Ã©|ï¿½|\*{3,}|已脱敏|已遮蔽|受控不披露|敏感数据已|\[redacted\]|Sensitive data removed/i;
export const leak =
  /底价|内部(?:备注|口径|专用|底租)|受限租户|保密样本甲|严禁外传甲|987,?65[456]|机密口播|internal only|floor price|restricted tenant/i;
export const office =
  /写字楼|商办|办公楼|甲级办公|空置率|租金|租户|CBD|带看|业主|商圈|楼宇|租期|物业费|选址|去化|免租|看房|租赁|可租面积|office market|lease term|vacancy|submarket/i;
const parser = new new JSDOM().window.DOMParser();
export function xmlDoc(source) {
  const doc = parser.parseFromString(source, 'application/xml');
  if (doc.querySelector('parsererror')) throw Error('Invalid XML');
  return doc;
}
export async function inspectDeck(bytes) {
  const zip = await JSZip.loadAsync(bytes);
  const slides = zip
    .file(/^ppt\/slides\/slide\d+\.xml$/)
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
  if (!slides.length) throw Error('No slides');
  const size = xmlDoc(await zip.file('ppt/presentation.xml').async('string')).getElementsByTagName('p:sldSz')[0];
  const pt = (node, attr) => Number(node.getAttribute(attr)) / 12700;
  const width = pt(size, 'cx'),
    height = pt(size, 'cy');
  const fonts = new Set(),
    pages = [],
    issues = [];
  for (const slide of slides) {
    const xml = await slide.async('string');
    const doc = xmlDoc(xml);
    for (const [, face] of xml.matchAll(/typeface="([^"]*)"/g)) fonts.add(face);
    const boxes = [];
    for (const shape of doc.getElementsByTagName('*')) {
      if (!['p:sp', 'p:pic', 'p:graphicFrame', 'p:cxnSp', 'p:grpSp'].includes(shape.tagName)) continue;
      const off = shape.getElementsByTagName('a:off')[0],
        ext = shape.getElementsByTagName('a:ext')[0];
      if (!off || !ext) throw Error(slide.name + ' missing transform');
      const x = pt(off, 'x'),
        y = pt(off, 'y'),
        w = pt(ext, 'cx'),
        h = pt(ext, 'cy');
      const text = Array.from(shape.getElementsByTagName('a:t'), (n) => n.textContent).join('');
      const kind =
        shape.tagName === 'p:grpSp'
          ? 'group'
          : shape.tagName === 'p:graphicFrame'
            ? 'graphic'
            : shape.tagName === 'p:pic'
              ? 'image'
              : text
                ? 'text'
                : 'decoration';
      const box = { x, y, w, h, kind, text };
      if (
        !(
          w > 0 &&
          h > 0 &&
          Math.min(x - width * 0.1, y - height * 0.1, width * 0.9 - x - w, height * 0.9 - y - h) >= -0.001
        )
      )
        issues.push({ slide: slide.name, reason: 'margin or size', box });
      // Decorative fills and rules are behind the content. Test every foreground pair.
      const foreground = (b) => !['decoration', 'group'].includes(b.kind);
      if (foreground(box))
        for (const b of boxes.filter(foreground)) {
          if (
            Math.min(x + w, b.x + b.w) - Math.max(x, b.x) > 0.001 &&
            Math.min(y + h, b.y + b.h) - Math.max(y, b.y) > 0.001
          )
            issues.push({ slide: slide.name, reason: 'collision', box, b });
        }
      boxes.push(box);
    }
    if (!boxes.some((b) => b.text.trim())) issues.push({ slide: slide.name, reason: 'blank' });
    pages.push({
      boxes,
      text: boxes
        .filter((b) => b.kind !== 'group')
        .map((b) => b.text)
        .join('\n'),
    });
  }
  for (const face of fonts)
    if (!['Microsoft YaHei', 'Arial', 'Calibri'].includes(face)) issues.push({ reason: 'font', face });
  if (!fonts.size) issues.push({ reason: 'no fonts' });
  const xml = (await Promise.all(zip.file(/\.xml$/).map((f) => f.async('string')))).join('\n');
  const charts = await Promise.all(
    zip
      .file(/^ppt\/charts\/chart\d+\.xml$/)
      .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))
      .map(async (f) => {
        const doc = xmlDoc(await f.async('string'));
        return Array.from(doc.getElementsByTagName('c:ser'), (ser) => {
          const values = (tag) =>
            Array.from(ser.getElementsByTagName(tag)[0].getElementsByTagName('c:v'), (node) => node.textContent);
          return { name: values('c:tx')[0], categories: values('c:cat'), values: values('c:val').map(Number) };
        });
      }),
  );
  return { pages, width, height, fonts: [...fonts], issues, xml, charts, text: pages.map((p) => p.text).join('\n') };
}
