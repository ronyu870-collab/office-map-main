import { documentTokens } from '../../intelligence/knowledge/parser';
import { expandKnowledgeConcepts } from './embeddings';

export function lexicalScore(query: string, excerpt: string) {
  const terms = new Set([...documentTokens(query), ...expandKnowledgeConcepts(query)]);
  if (!terms.size) return 0;
  const full = new Set([...documentTokens(excerpt), ...expandKnowledgeConcepts(excerpt)]);
  const fields = excerpt.split('\n').filter(line => line.includes('|'))
    .map(line => line.replace(/^\s*\|/, '').split('|')[0]).join(' ');
  const labels = new Set([...documentTokens(fields), ...expandKnowledgeConcepts(fields)]);
  let score = 0;
  for (const term of terms) score += labels.has(term) ? 1.8 : full.has(term) ? 1 : 0;
  return Math.min(1, score / terms.size);
}

type Hit = { excerpt: string; keywordScore: number | null; vectorScore: number | null };
/** Apply the database's reciprocal rank constant to authorized candidates only. */
export function fuseKnowledge<T extends Hit>(query: string, candidates: readonly T[]) {
  const scored = candidates.map(hit => ({ hit, lexical: Math.max(hit.keywordScore ?? 0, lexicalScore(query, hit.excerpt)),
    vector: hit.vectorScore ?? 0, score: 0 }));
  for (const field of ['lexical', 'vector'] as const) {
    scored.filter(row => row[field] > 0).sort((a, b) => b[field] - a[field]).forEach((row, rank) => {
      row.score += 1 / (61 + rank);
    });
  }
  return scored.sort((a, b) => b.score - a.score || b.lexical - a.lexical || b.vector - a.vector);
}
