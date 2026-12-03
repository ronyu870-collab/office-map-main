export const SUBMARKET_COVER_BUCKET = 'building-sales-materials';

export const SUBMARKET_COVER_SLUGS = {
  CBD: 'cbd',
  金融街: 'financial-street',
  中关村: 'zhongguancun',
  '望京-酒仙桥': 'wangjing-jiuxianqiao',
  丽泽: 'lize',
  东城商务区: 'dongcheng',
  燕莎: 'yansha',
  亚奥: 'yayao',
  上地: 'shangdi',
  亦庄: 'yizhuang',
  丰台科技园: 'fengtai-park',
  北清路: 'beiqinglu',
  四季青: 'sijiqing',
  通惠河传媒走廊: 'tonghuihe',
  通州: 'tongzhou',
  玉渊潭: 'yuyuantan',
} as const;

export const SUBMARKET_COVER_CONTENT_TYPES = {
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
} as const;

const coverPath = /^submarket-covers\/v1\/([a-z0-9-]+)\/[A-Za-z0-9][A-Za-z0-9._-]{0,119}\.(jpg|jpeg|png|webp)$/;

export function isSubmarketCoverPath(path: unknown, submarket: string): path is string {
  if (typeof path !== 'string' || !Object.hasOwn(SUBMARKET_COVER_SLUGS, submarket)) return false;
  const match = coverPath.exec(path);
  return match?.[0] === path && match[1] === SUBMARKET_COVER_SLUGS[submarket as keyof typeof SUBMARKET_COVER_SLUGS];
}

export function versionedSubmarketCoverPath(market: string, sha256: string, ext: keyof typeof SUBMARKET_COVER_CONTENT_TYPES) {
  const slug = SUBMARKET_COVER_SLUGS[market as keyof typeof SUBMARKET_COVER_SLUGS];
  const path = `submarket-covers/v1/${slug}/cover-${sha256.slice(0, 12)}.${ext}`;
  if (!isSubmarketCoverPath(path, market)) throw new Error(market + '封面路径无效');
  return path;
}
