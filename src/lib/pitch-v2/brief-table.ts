export function briefTableText(rows: readonly (readonly string[])[]) {
  const rowText = (row: readonly string[]) => row.join(' ').trim();
  const [headers, ...body] = rows;
  if (!headers || headers.length < 2 || !body.length || !headers.every(Boolean)
    || new Set(headers).size !== headers.length || !body.every(row => row.length === headers.length)) return rows.map(rowText).join('\n');
  const pipeRow = (row: readonly string[]) => '| ' + row.map(cell => cell.replaceAll('|', '\\|').replace(/\s+/g, ' ')).join(' | ') + ' |';
  return [pipeRow(headers), pipeRow(headers.map(() => '---')), ...body.map(pipeRow)].join('\n');
}
