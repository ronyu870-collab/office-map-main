/** Accept one JSON payload, including a single Markdown block with surrounding prose. */
export function parseModelJson(content) {
  if (typeof content !== 'string') return null;
  const body = content.trim();
  try { return JSON.parse(body); }
  catch {
    const blocks = [...body.matchAll(/(?:^|\r?\n)[ \t]*```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*```(?=[ \t]*(?:\r?\n|$))/gi)];
    const payload = blocks.length === 1 ? blocks[0][1]
      : blocks.length === 0 ? body.match(/^```(?:json)?\s*([\s\S]+?)\s*```$/i)?.[1] : undefined;
    if (!payload) return null;
    try { return JSON.parse(payload); }
    catch { return null; }
  }
}
