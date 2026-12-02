import { describe, expect, it } from 'vitest';
import { normalizeSubmarket, resolveBuildingCandidates, resolveBuildingEntity, submarketDatabaseNames } from './index';
import { resolveBuildingCandidates as legacyResolver } from '../../intelligence/query/buildingIntent';

const rows = [
  { id: 'id-a', name: '同名中心', nameEn: 'Central Tower A', submarket: '望京／酒仙桥', aliases: ['东翼'] },
  { id: 'id-b', name: '同名中心', nameCn: '北座', submarket: 'CBD' },
];

describe('shared building identity', () => {
  it('keeps the legacy resolver and recognizes ID, bilingual names and uppercase/fullwidth aliases', () => {
    expect(legacyResolver).toBe(resolveBuildingCandidates);
    expect(resolveBuildingEntity({ building_id: ' ID-B ' }, rows).unique?.id).toBe('id-b');
    expect(resolveBuildingEntity({ name: 'Ｃｅｎｔｒａｌ  Tower—A' }, rows).unique?.id).toBe('id-a');
    expect(resolveBuildingEntity({ name: '北座' }, rows).unique?.id).toBe('id-b');
    expect(resolveBuildingEntity({ name: '东翼' }, rows).unique?.id).toBe('id-a');
  });

  it('retains ambiguity, project identity and governed allowlisted matches', () => {
    expect(resolveBuildingEntity({ name: '同名中心' }, rows).reason).toBe('ambiguous');
    expect(resolveBuildingEntity({ name: '同名中心', submarket: 'cbd' }, rows).unique?.id).toBe('id-b');
    expect(resolveBuildingEntity({ name: '园区' }, rows, [], [{ building_id: 'id-a' }]).reason).toBe('project');
    expect(resolveBuildingEntity({ name: '特许别名' }, rows, [{ building_id: 'outside' }]).candidates).toEqual([]);
    expect(resolveBuildingEntity({ building_id: 'outside', name: '北座' }, rows).unique).toBeNull();
    expect(resolveBuildingEntity({ name: '  -  ' }, rows).candidates).toEqual([]);
  });

  it('uses the existing submarket dictionary', () => {
    expect(normalizeSubmarket('望京 / 酒仙桥')).toBe('望京-酒仙桥');
    expect(submarketDatabaseNames('北京经济技术开发区')).toContain('亦庄');
  });
});
