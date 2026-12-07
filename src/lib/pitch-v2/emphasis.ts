export type PitchTextRun = { text: string; emphasis?: true };

export function pitchTextRuns(value: string): PitchTextRun[] {
  const runs: PitchTextRun[] = [];
  let end = 0;
  for (const match of value.matchAll(/\*\*([^*\n\r]+)\*\*/g)) {
    if (!match[1].trim()) continue;
    if (match.index > end) runs.push({ text: value.slice(end, match.index) });
    runs.push({ text: match[1], emphasis: true });
    end = match.index + match[0].length;
  }
  if (end < value.length) runs.push({ text: value.slice(end) });
  return runs;
}

export const plainPitchText = (value: string) => pitchTextRuns(value).map(run => run.text).join('');

export function slicePitchRuns(runs: PitchTextRun[], from: number, to = Infinity): PitchTextRun[] {
  let offset = 0;
  return runs.flatMap(run => {
    const start = offset;
    offset += run.text.length;
    const left = Math.max(from, start);
    const right = Math.min(to, offset);
    return left < right ? [{ ...run, text: run.text.slice(left - start, right - start) }] : [];
  });
}

export function encodePitchRuns(runs: PitchTextRun[]) {
  const compact: PitchTextRun[] = [];
  for (const run of runs) {
    const last = compact.at(-1);
    if (last && last.emphasis === run.emphasis) last.text += run.text;
    else compact.push({ ...run });
  }
  return compact.map(run => run.emphasis
    ? run.text.replace(/[^*\r\n]+/g, line => {
      const words = line.trim();
      if (!words) return line;
      const start = line.indexOf(words);
      return `${line.slice(0, start)}**${words}**${line.slice(start + words.length)}`;
    }) : run.text).join('');
}

export function emphasizePitchSelection(value: string, start: number, end: number, remove = false) {
  const runs = pitchTextRuns(value);
  const selected = slicePitchRuns(runs, start, end);
  const emphasis = !remove && selected.some(run => !run.emphasis && run.text.trim());
  return encodePitchRuns([
    ...slicePitchRuns(runs, 0, start), { text: selected.map(run => run.text).join(''), emphasis: emphasis ? true : undefined },
    ...slicePitchRuns(runs, end),
  ]);
}

export function replacePitchSelection(value: string, start: number, end: number, replacement: PitchTextRun[]) {
  const runs = pitchTextRuns(value);
  return encodePitchRuns([...slicePitchRuns(runs, 0, start), ...replacement, ...slicePitchRuns(runs, end)]);
}

export function editPlainPitchText(value: string, next: string) {
  const plain = plainPitchText(value);
  if (plain === next) return value;
  let start = 0;
  let tail = 0;
  while (start < plain.length && start < next.length && plain[start] === next[start]) start++;
  while (tail < plain.length - start && tail < next.length - start && plain.at(-1 - tail) === next.at(-1 - tail)) tail++;
  const end = plain.length - tail;
  const selected = slicePitchRuns(pitchTextRuns(value), start === end ? Math.max(0, start - 1) : start, end);
  return replacePitchSelection(value, start, end, [{
    text: next.slice(start, next.length - tail), emphasis: selected.length && selected.every(run => run.emphasis) ? true : undefined,
  }]);
}

export function simplifyPitchSelection(value: string) {
  const next = value
    .replace(/(^|[。！？；.!?;]\s*)(?:值得注意的是|需要指出的是|需要说明的是|综上所述|众所周知)[，,:：]\s*/gu, '$1')
    .replace(/(^|[.!?;]\s*)(?:it is worth noting that|it is important to note that)\s+/gi, '$1');
  return next.trim() ? next : value;
}
