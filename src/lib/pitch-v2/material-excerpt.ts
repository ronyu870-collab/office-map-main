import { MAX_PITCH_MATERIAL_LENGTH } from './intake';

// Sample complete rows throughout the file after redaction. Never cut through an amount or unit.
export function materialExcerpt(text: string, max = MAX_PITCH_MATERIAL_LENGTH) {
  if (text.length <= max) return text;
  const units = text.split(/\r?\n|(?<=[。！？])(?=[^\t|\n])/u).filter(Boolean).flatMap(line => {
    if (line.length < max) return [line];
    const chunks: string[] = [];
    let start = 0;
    const width = Math.max(1, Math.floor(max / 4));
    while (start < line.length) {
      let end = Math.min(line.length, start + width);
      while (end < line.length && /[\d.,%㎡年月日元万亿/]/u.test(line[end - 1]) && /[\d.,%㎡年月日元万亿/]/u.test(line[end])) end++;
      if (end < line.length && /[\uD800-\uDBFF]/.test(line[end - 1])) end++;
      chunks.push(line.slice(start, end));
      start = end;
    }
    return chunks;
  });
  const stride = Math.max(1, Math.ceil(text.length / max));
  const selected = new Map<number, string>();
  let remaining = max;
  function keep(index: number) {
    const line = units[index];
    if (!line || selected.has(index) || line.length + 1 > remaining) return;
    selected.set(index, line);
    remaining -= line.length + 1;
  }
  keep(0);
  keep(units.length - 1);
  units.forEach((line, i) => { if (/^#{1,6}\s|^第.{1,6}[章节]|^\|?\s*:?-{3}/u.test(line)) { keep(i - 1); keep(i); } });
  for (let offset = 0; offset < stride && remaining > 1; offset++)
    for (let i = offset; i < units.length; i += stride) keep(i);
  return [...selected].sort(([a], [b]) => a - b).map(([, line]) => line).join('\n');
}
