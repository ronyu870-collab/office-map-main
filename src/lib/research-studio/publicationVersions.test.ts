// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { resolvePublicationVersion, type PublicationRollout } from './publicationVersions';

const reader = { canRead: true, canReview: false };
const reviewer = { canRead: true, canReview: true };
const q3 = { series: 'quarterly-research', edition: '2026Q3' };
const q2 = { series: 'quarterly-research', edition: '2026Q2' };
const occupier = { series: 'occupier-insights', edition: '2026-11' };

describe('按出版系列、期次和服务端资格决定阅读入口', () => {
  it.each([q2, q3, occupier])('正式发布的 $edition 默认打开最新阅读版，保留历史阅读版', request => {
    const suffix = request.series === 'quarterly-research' ? '?edition=' + request.edition : '';
    const latest = resolvePublicationVersion(request, reader);
    expect(latest).toMatchObject({ version: 'reading', label: '最新阅读版', href: '/' + request.series + '/v3' + suffix });
    expect(resolvePublicationVersion(request, reviewer)).toEqual(latest);
    expect(resolvePublicationVersion({ ...request, version: 'current' }, reader)).toMatchObject({
      version: 'current', label: '历史阅读版', href: '/' + request.series + '/v2' + suffix,
    });
    expect(resolvePublicationVersion(request, { canRead: false, canReview: true })).toBeNull();
  });

  it.each([q2, q3, occupier])('审核中的 $edition 默认保留现有网页', request => {
    const states: PublicationRollout = {
      'quarterly-research': { '2026Q2': 'review', '2026Q3': 'review' },
      'occupier-insights': { '2026-11': 'review' },
    };
    const current = resolvePublicationVersion(request, reader, states);
    expect(current?.version).toBe('current');
    expect(current?.href).toContain('/' + request.series + '/v2');
    expect(resolvePublicationVersion(request, reviewer, states)).toEqual(current);
    const reading = { ...request, version: 'reading' };
    expect(resolvePublicationVersion(reading, reader, states)).toBeNull();
    expect(resolvePublicationVersion(reading, reviewer, states)?.href).toContain('/' + request.series + '/v3');
    expect(resolvePublicationVersion(reading, { canRead: false, canReview: true }, states)).toBeNull();
  });

  it('一季发布、另一季回退，不影响企业专题或原版演示稿', () => {
    const states: PublicationRollout = {
      'quarterly-research': { '2026Q2': 'published', '2026Q3': 'rollback' },
      'occupier-insights': { '2026-11': 'review' },
    };
    expect(resolvePublicationVersion(q2, reader, states)?.version).toBe('reading');
    expect(resolvePublicationVersion({ ...q2, version: 'current' }, reader, states)?.version).toBe('current');
    expect(resolvePublicationVersion(q3, reviewer, states)?.version).toBe('current');
    expect(resolvePublicationVersion({ ...q3, version: 'reading' }, reviewer, states)).toBeNull();
    expect(resolvePublicationVersion(occupier, reader, states)?.version).toBe('current');
    expect(resolvePublicationVersion({ ...q2, version: 'classic' }, reader, states)?.href)
      .toBe('/quarterly-research/compare?reader=classic&edition=2026Q2');
    expect(resolvePublicationVersion(q2, reader)?.version).toBe('reading');
  });

  it('专题可单独发布，未指定期次取各系列的当前期次', () => {
    const states: PublicationRollout = {
      'quarterly-research': { '2026Q2': 'review', '2026Q3': 'review' },
      'occupier-insights': { '2026-11': 'published' },
    };
    expect(resolvePublicationVersion({ series: occupier.series }, reader, states)).toMatchObject({
      edition: '2026-11', version: 'reading', href: '/occupier-insights/v3',
    });
    expect(resolvePublicationVersion({ series: q3.series }, reader, states)).toMatchObject({
      edition: '2026Q3', version: 'current',
    });
  });

  it('未登记的系列、跨系列期次、空值和工程别名不能用来切换入口', () => {
    for (const request of [
      { series: 'unknown' }, { ...q3, edition: '' }, { ...q2, edition: '__proto__' },
      { ...q3, edition: '2026-11' }, { ...occupier, edition: '2026Q3' },
      { ...occupier, version: 'classic' }, { ...q3, version: 'v3' }, { ...q2, version: '' },
    ]) expect(resolvePublicationVersion(request, reviewer)).toBeNull();
  });

  it('可见名称只描述阅读形式', () => {
    const labels = ['classic', 'current', 'reading'].map(version =>
      resolvePublicationVersion({ ...q2, version }, reviewer)?.label);
    expect(labels).toEqual(['传统演示稿', '历史阅读版', '最新阅读版']);
    for (const label of labels) {
      expect(label).toMatch(/^[\u4e00-\u9fff]+$/);
      expect(label).not.toMatch(/旗舰版|原生版|试用版|管理员|协议|版本号/);
    }
  });
});
