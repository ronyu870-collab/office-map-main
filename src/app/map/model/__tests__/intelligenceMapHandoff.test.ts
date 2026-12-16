import { describe, expect, it } from 'vitest';

import { parseIntelligenceMapHandoff } from '../intelligenceMapHandoff';

describe('Intelligence map handoff', () => {
  it('restores supported filters, including a zero rent floor', () => {
    const parsed = parseIntelligenceMapHandoff(new URLSearchParams(
      'source=intelligence&v=1&submarket=望京-酒仙桥&projectType=甲级写字楼&rentMinMonthly=0&rentMaxMonthly=212.9&cap=location&cap=rent&cap=grade&cap=unknown'));
    expect(parsed?.appliedCapabilities).toEqual(['location', 'rent', 'grade']);
    expect(parsed?.filterState.submarkets).toEqual(['望京-酒仙桥']);
    expect(parsed?.filterState.projectTypes).toEqual(['甲级写字楼']);
    expect(parsed?.filterState.numericFilters.map(item => item.value)).toEqual([0, 212.9]);
  });

  it('keeps case projects with valid candidates and rejects invalid selections', () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const params = new URLSearchParams({ source: 'intelligence', v: '1', candidate: id, caseProject: id });
    params.append('candidate', id);
    expect(parseIntelligenceMapHandoff(params)).toMatchObject({ candidateIds: [id], caseProject: id });
    params.append('candidate', 'invalid');
    expect(parseIntelligenceMapHandoff(params)).toBeNull();
    params.delete('candidate');
    params.set('building', id);
    expect(parseIntelligenceMapHandoff(params)?.caseProject).toBeUndefined();
    params.set('building', 'invalid');
    expect(parseIntelligenceMapHandoff(params)).toBeNull();
  });

  it('rejects malformed, contradictory, or partially tampered map query values instead of trusting URL input', () => {
    expect(parseIntelligenceMapHandoff(new URLSearchParams('source=intelligence&v=1&district=朝阳区&submarket=CBD'))).toBeNull();
    expect(parseIntelligenceMapHandoff(new URLSearchParams('source=intelligence&v=1&rentMinMonthly=300&rentMaxMonthly=200'))).toBeNull();
    expect(parseIntelligenceMapHandoff(new URLSearchParams('source=intelligence&v=1&submarket=不存在的商圈'))).toBeNull();
    expect(parseIntelligenceMapHandoff(new URLSearchParams('source=intelligence&v=1&submarket=CBD&submarket=不存在的商圈'))).toBeNull();
    expect(parseIntelligenceMapHandoff(new URLSearchParams('source=intelligence&v=1&submarket=CBD&rentMaxMonthly=not-a-number'))).toBeNull();
  });
});
