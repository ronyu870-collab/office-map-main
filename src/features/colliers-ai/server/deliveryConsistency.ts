const commentOpen = ['<!--'];
const commentClose = ['-->', '--!>'];

type CommentState = { pending: string; inside: boolean };

function withoutComments(state: CommentState, incoming: string) {
  let text = state.pending + incoming;
  let visible = '';
  state.pending = '';
  while (text) {
    const tokens = state.inside ? commentClose : commentOpen;
    const match = tokens.map(token => ({ token, index: text.indexOf(token) }))
      .filter(({ index }) => index >= 0).sort((a, b) => a.index - b.index)[0];
    if (match) {
      if (!state.inside) visible += text.slice(0, match.index);
      text = text.slice(match.index + match.token.length);
      state.inside = !state.inside;
      continue;
    }
    // Retain only a possible split delimiter so long comments need no buffer.
    const partial = tokens.flatMap(token => [1, 2, 3].map(length => token.slice(0, length)))
      .sort((a, b) => b.length - a.length).find(prefix => text.endsWith(prefix));
    if (partial) state.pending = partial;
    if (!state.inside) visible += partial ? text.slice(0, -partial.length) : text;
    break;
  }
  return visible;
}

export function cleanEnglishAnswer(text: string) {
  const state = { pending: '', inside: false };
  return withoutComments(state, text) + (state.inside ? '' : state.pending);
}

/** Filter the SDK's answer deltas before SSE conversion and turn persistence. */
export function stripEnglishAnswerComments<T extends { type: string }>(stream: ReadableStream<T>): ReadableStream<T> {
  const active = new Map<string, CommentState & { chunk: T }>();
  return stream.pipeThrough(new TransformStream<T, T>({
    transform(value, controller) {
      const { id, text } = value as T & { id?: string; text?: string };
      if (value.type === 'text-delta' && id !== undefined && typeof text === 'string') {
        const state = active.get(id) ?? { inside: false, pending: '', chunk: value };
        active.set(id, state);
        const visible = withoutComments(state, text);
        if (visible) controller.enqueue({ ...value, text: visible });
        return;
      }
      if (value.type === 'text-end' && id !== undefined) {
        const state = active.get(id);
        if (state?.pending && !state.inside) controller.enqueue({ ...state.chunk, text: state.pending });
        active.delete(id);
      }
      controller.enqueue(value);
    },
    flush(controller) {
      for (const state of active.values()) {
        if (state.pending && !state.inside) controller.enqueue({ ...state.chunk, text: state.pending });
      }
    },
  }));
}

export function checkDeliveryConsistency(answer: string, evidence: {
  sources: readonly string[];
  permissionDenied?: boolean;
  conflicting?: boolean;
}) {
  if (!answer.trim()) return [];
  const cited = [...answer.matchAll(/〔([^〔〕\n]+)〕/g)].map(match => match[1]);
  const sources = new Set(evidence.sources);
  const issues: string[] = [];
  if (cited.some(name => !sources.has(name))) issues.push('unknown_source');
  if (sources.size && !cited.some(name => sources.has(name))) issues.push('missing_source');
  if (evidence.permissionDenied && !/权限|未获权|无法(?:访问|查看|披露|提供)|授权|access|permission/i.test(answer)) {
    issues.push('missing_permission_boundary');
  }
  if (evidence.conflicting && (!/冲突|不一致|不同|分歧|口径有异|conflict|differ/i.test(answer)
    || !/待核|核对|核实|核验|确认|verif|confirm/i.test(answer))) issues.push('missing_conflict_boundary');
  return issues;
}
