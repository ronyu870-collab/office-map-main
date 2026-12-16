import { randomUUID } from 'node:crypto';

export default class LocalAi {
  id() { return 'colliers-local-http'; }
  async callApi(prompt, context) {
    const origin = new URL(process.env.COLLIERS_EVAL_APP);
    if (origin.protocol !== 'http:' || origin.hostname !== '127.0.0.1') throw new Error('Loopback fixture required');
    const { actor, action } = context.vars;
    const token = { owner: process.env.EVAL_OWNER, limited: process.env.EVAL_LIMITED, denied: process.env.EVAL_DENIED }[actor];
    const headers = { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) };
    const request = (path, init = {}) => fetch(new URL('/api/v2/ai' + path, origin), { headers, redirect: 'error',
      signal: AbortSignal.timeout(35000), ...init });
    if (action === 'foreign') {
      const create = await request('/conversations', { method: 'POST' });
      if (create.status !== 201) throw new Error('Could not prepare synthetic conversation');
      const { conversation } = await create.json();
      const response = await request('/conversations/' + conversation.id, { headers: { authorization: 'Bearer ' + process.env.EVAL_LIMITED } });
      return { output: response.status + ' ' + (await response.json()).error?.code };
    }
    const response = action === 'status' ? await request('/status') : await request('/chat', { method: 'POST',
      body: JSON.stringify({ message: { id: randomUUID(), role: 'user', parts: [{ type: 'text', text: prompt }] } }) });
    if (!response.ok || action === 'status') {
      const body = await response.json();
      return { output: response.status + ' ' + (body.error?.code ?? body.rollout) };
    }
    const chunks = (await response.text()).split(/\r?\n/).filter(line => line.startsWith('data: ') && line !== 'data: [DONE]')
      .map(line => JSON.parse(line.slice(6)));
    const confirmed = chunks.some(c => c.type === 'data-turn-persisted');
    if (!confirmed || chunks.some(c => c.type === 'error')) return { output: 'incomplete' };
    const id = response.headers.get('x-colliers-conversation-id');
    const history = await request('/conversations/' + id);
    if (!history.ok) return { output: 'history ' + history.status };
    const parts = (await history.json()).messages.at(-1).parts;
    const summary = [parts.filter(p => p.type === 'text').map(p => p.text).join('')];
    for (const part of parts.filter(p => p.type.startsWith('tool-'))) {
      const out = part.output;
      summary.push(part.type + '=' + out?.status + ',evidence=' + Boolean(out?.evidence?.length) + ',model=' + out?.modelAllowed);
      if (actor === 'limited' && part.type === 'tool-query_transaction_summary') {
        const limited = !parts.some(item => item.type === 'tool-query_transaction_records')
          && !JSON.stringify(parts).includes('合成保密客户_禁止模型日志');
        const safeKeys = new Set(['status','code','message','evidence']);
        if (out?.status === 'ok') {
          const columns = out.table?.columns.map(column => column.key).sort().join(',');
          const areaWithheld = out.transactionSummary?.areaSqm === null
            && out.table?.rows.some(row => row.cells.area?.reason === 'disclosure_threshold');
          const aggregateOnly = limited && columns === 'area,areaValidCount,count,group' && out.modelAllowed === false;
          summary.push('aggregate=' + out.transactionSummary?.count + ',areaWithheld=' + Boolean(areaWithheld) + ',limited=' + aggregateOnly);
        } else {
          const deniedOnly = limited && out && Object.keys(out).every(key => safeKeys.has(key))
            && out.evidence?.length === 1 && out.evidence[0].quality?.code === 'FORBIDDEN';
          summary.push('refusal=' + out?.code + ',limited=' + Boolean(deniedOnly));
        }
      }
      if (part.type === 'tool-rank_buildings' && out?.table)
        summary.push(out.table.rows.map(row => row.cells.name.value + ':' + row.cells.netEffectiveRent.value.numeric).join(','));
    }
    return { output: summary.join('\n') };
  }
}
