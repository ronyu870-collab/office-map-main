import { describe, expect, it } from 'vitest';
import { extractCompactAuthor, extractCompactLicenseLabel, resolvePhotoCredit } from '../attribution';

describe('building photo compact attribution', () => {
  it('strips platform names, license text, prefixes, and parenthetical boilerplate down to the minimal author name', () => {
    expect(extractCompactAuthor('N509FZ / Wikimedia Commons / CC BY-SA 4.0', 'Wikimedia Commons／N509FZ')).toBe('N509FZ');
    expect(extractCompactAuthor(null, 'Wikimedia Commons／N509FZ')).toBe('N509FZ');
    expect(extractCompactAuthor('摄影：N509FZ / CC BY-SA 4.0', 'Wikimedia Commons')).toBe('N509FZ');
    expect(extractCompactAuthor('Christian Gahl / schlaich bergermann partner')).toBe('Christian Gahl');
    expect(extractCompactAuthor('Tim Griffith / SOM')).toBe('Tim Griffith');
    expect(extractCompactAuthor('HGEsch Photography / KPF')).toBe('HGEsch Photography');
    expect(extractCompactAuthor('SOHO中国官方租赁平台')).toBe('SOHO中国');
    expect(extractCompactAuthor('Mapletree 丰树（业主）')).toBe('Mapletree 丰树');
    expect(extractCompactAuthor('Gansam Architects（建筑设计方）')).toBe('Gansam Architects');
    expect(extractCompactAuthor('Hines（海因斯）')).toBe('Hines');
    expect(extractCompactAuthor('北辰写字楼招商信息平台（beichenxzl.com）')).toBe('北辰写字楼');
    expect(extractCompactAuthor('丰台区投资促进中心供稿；《丰台报》丰台区融媒体中心')).toBe('丰台区投资促进中心');
  });

  it('derives concise standard license labels from Creative Commons URLs and falls back safely', () => {
    expect(extractCompactLicenseLabel('https://creativecommons.org/licenses/by-sa/4.0/')).toBe('CC BY-SA 4.0');
    expect(extractCompactLicenseLabel('https://creativecommons.org/licenses/by/4.0/')).toBe('CC BY 4.0');
    expect(extractCompactLicenseLabel('https://creativecommons.org/publicdomain/zero/1.0/')).toBe('CC0');
    expect(extractCompactLicenseLabel('https://photos.example.com/license')).toBe('许可');
    expect(extractCompactLicenseLabel(null)).toBeNull();
  });

  it('returns compact hyperlinked credit for licensed photos and omits clutter for un-licensed map photos', () => {
    expect(resolvePhotoCredit({
      attribution_text: 'N509FZ / Wikimedia Commons / CC BY-SA 4.0',
      source_name: 'Wikimedia Commons／N509FZ',
      source_url: 'https://commons.wikimedia.org/wiki/File:Minmetals_Plaza_(20230419093638).jpg',
      license_url: 'https://creativecommons.org/licenses/by-sa/4.0/',
    })).toEqual({
      author: 'N509FZ',
      authorUrl: 'https://commons.wikimedia.org/wiki/File:Minmetals_Plaza_(20230419093638).jpg',
      licenseLabel: 'CC BY-SA 4.0',
      licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
    });

    expect(resolvePhotoCredit({
      attribution_text: '英蓝集团',
      source_name: '英蓝集团',
      source_url: 'https://m.winlandcorp.com/en/building/beijing.html',
      license_url: null,
    })).toBeNull();

    expect(resolvePhotoCredit({
      attribution_text: '英蓝集团',
      source_name: '英蓝集团',
      source_url: 'https://m.winlandcorp.com/en/building/beijing.html',
      license_url: null,
    }, { includeUnattributedSource: true })).toEqual({
      author: '英蓝集团',
      authorUrl: 'https://m.winlandcorp.com/en/building/beijing.html',
      licenseLabel: null,
      licenseUrl: null,
    });
  });

  it('rejects unsafe source and license URLs', () => {
    expect(resolvePhotoCredit({
      attribution_text: 'N509FZ',
      source_url: 'javascript:alert(1)',
      license_url: 'https://creativecommons.org/licenses/by-sa/4.0/',
    })).toEqual({
      author: 'N509FZ',
      authorUrl: null,
      licenseLabel: 'CC BY-SA 4.0',
      licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
    });
  });
});
