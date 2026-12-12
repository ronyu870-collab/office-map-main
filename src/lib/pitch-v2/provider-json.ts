/** Read one complete JSON payload and keep duplicate keys ambiguous, even after repair. */
export function parsePitchProviderJson(text: string): unknown {
  const fences = [...text.matchAll(/(?:^|\n)[ \t]*```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*```(?=[ \t]*(?:\r?\n|$))/gi)]
    .filter(match => match[1].trimStart().startsWith('{'));
  if (fences.length > 1) throw new SyntaxError('Ambiguous JSON blocks');
  const input = (fences[0]?.[1] ?? text).replace(/^[\s\uFEFF]+/, '');
  const start = input.indexOf('{');
  if (start < 0) throw new SyntaxError('Missing JSON object');
  const stack: { closer: string; keys?: Set<string> }[] = [];
  let json = '';
  let end = start;
  for (let i = start; i < input.length; i++) {
    const char = input[i];
    if (char === '"') {
      const token = /^"(?:\\[\s\S]|[^"\\])*"/u.exec(input.slice(i))?.[0];
      if (!token) throw new SyntaxError('Incomplete JSON string');
      const clean = token.replace(/[\u0000-\u001F]/g, char => JSON.stringify(char).slice(1, -1));
      if (/^[\s\u0000-\u001F]*:/.test(input.slice(i + token.length))) {
        const keys = stack.at(-1)?.keys;
        const key: string = JSON.parse(clean);
        if (keys?.has(key)) throw new SyntaxError('Duplicate JSON field');
        keys?.add(key);
      }
      json += clean;
      i += token.length - 1;
    } else if (char === '{' || char === '[') {
      stack.push({ closer: char === '{' ? '}' : ']', keys: char === '{' ? new Set() : undefined });
      json += char;
    } else if (char === '}' || char === ']') {
      if (stack.pop()?.closer !== char) throw new SyntaxError('Mismatched JSON delimiters');
      json = json.replace(/,\s*$/, '') + char;
      if (!stack.length) { end = i + 1; break; }
    } else if (!/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\uFEFF]/.test(char)) json += char;
  }
  if (stack.length || /(?:^|\n)\s*(?:```(?:json)?\s*)?\{/.test(input.slice(end))) throw new SyntaxError('Incomplete or ambiguous JSON');
  return JSON.parse(json);
}
