import { mediaTermsMatch, searchMediaCatalog, type MediaAsset, type MediaCategory, type MediaSearch } from '@/src/lib/media-library/catalog';
import { isMediaImageUrl } from '@/src/lib/media-library/urls';
import { isPlausiblePitchImage, pitchMediaIdentity, pitchSlideImageUrls, pitchSlideImages } from './image-source';
import { pitchMediaCatalog, pitchMediaFromAsset } from './media-catalog';
import { isPinnedPitchSourcePage } from './source-replay';
import { layoutPitchPage, type PitchMark } from './themes';
import { pitchMediaSchema, type PitchDeck, type PitchMedia, type PitchSlide } from './types';
import { publicPitchModelText } from './model-input';

type ImageMark = Extract<PitchMark, { kind: 'image' }>;
type DeckMediaOptions = {
  assets: readonly MediaAsset[];
  authorizedUrls?: Iterable<string>;
  authorizedAlternatives?: ReadonlyMap<string, readonly PitchMedia[]>;
  primaryPhotoPages?: ReadonlyMap<string, string>;
  excludeUrls?: Iterable<string>;
  templateFallbacks?: boolean;
  keepPageIds?: ReadonlySet<string>;
  topics?: ReadonlyMap<string, string>;
  title?: string;
};
const localArt = new Set(pitchMediaCatalog.map(photo => photo.src));

const targetAspects = { '16:9': 16 / 9, '4:3': 4 / 3, '3:4': 3 / 4, '21:9': 21 / 9 } as const;
function nearestAspect(mark: ImageMark | undefined): MediaAsset['aspect'] {
  if (!mark) return '16:9';
  const ratio = mark.box.w / mark.box.h;
  return (Object.keys(targetAspects) as MediaAsset['aspect'][]).reduce((best, current) =>
    Math.abs(Math.log(targetAspects[current] / ratio)) < Math.abs(Math.log(targetAspects[best] / ratio)) ? current : best);
}

function darkSurface(color?: string) {
  const channels = color?.match(/^#([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i);
  if (!channels) return false;
  const [r, g, b] = channels.slice(1).map(channel => Number.parseInt(channel, 16));
  return r * .213 + g * .715 + b * .072 < 110;
}

function pitchMediaSearch(slide: PitchSlide, deck: PitchDeck, mark: ImageMark | undefined, topic: string, market?: string): MediaSearch {
  const shell = slide.kind === 'cover' || slide.kind === 'chapter-divider';
  const dark = darkSurface(mark?.shade ?? mark?.background) || /^(colliers-(midnight|horizon|signature)|dark-|full-bleed-hero)/.test(slide.variant);
  const keywords = [slide.title, slide.subtitle, topic].filter(Boolean).join(' ').slice(0, 500);
  const category: MediaCategory | readonly MediaCategory[] =
    slide.kind === 'cover' ? 'cover-hero'
      : slide.kind === 'chapter-divider' ? 'chapter-divider'
        : slide.kind === 'closing-contact' || slide.kind === 'agenda' ? ['corporate-business', 'functional-general']
          : market || slide.kind === 'spotlight' ? ['beijing-submarkets', 'architecture-details']
            : /ESG|LEED|低碳|可持续|sustainab/i.test(keywords) ? 'esg-sustainability'
              : /金融|律所|法律|finance|legal|law firm/i.test(keywords) ? 'industry-finance-law'
                : /科技|人工智能|互联网|\bAI\b|technology/i.test(keywords) ? 'industry-tech-ai'
                  : /医药|生命科学|消费|life.science|pharma|consumer/i.test(keywords) ? 'industry-life-consumer'
                    : /交通|通勤|地铁|transit|metro/i.test(keywords) ? 'urban-transit-macro'
                      : ['workplace-interior', 'architecture-details', 'corporate-business'];
  return {
    category, module: 'ppt-studio', scenario: deck.scenario,
    slideUse: slide.kind === 'cover' ? 'cover' : slide.kind === 'chapter-divider' ? 'divider'
      : slide.kind === 'closing-contact' ? 'closing' : slide.kind === 'agenda' ? 'banner' : 'card',
    submarket: market ?? keywords, industry: keywords, keywords, aspect: nearestAspect(mark),
    tone: dark ? 'dark' : ['light', 'warm', 'neutral'],
    ...(dark && shell && { safeZone: ['left', 'bottom'] as const }),
  };
}

export function createDeckMediaAssigner(options: DeckMediaOptions) {
  const { assets, keepPageIds, topics, title } = options;
  const authorized = new Set(options.authorizedUrls);
  const excluded = Array.from(options.excludeUrls ?? [], pitchMediaIdentity);
  const used = new Set(excluded);
  const allowedBackups = pitchMediaCatalog.filter(photo => !authorized.has(photo.src));
  const unused = (src: string) => !used.has(pitchMediaIdentity(src));
  const claim = (media: PitchMedia) => {
    used.add(pitchMediaIdentity(media.src));
    return media;
  };

  return (slide: PitchSlide, deck: PitchDeck, index: number): PitchSlide => {
    if (keepPageIds?.has(slide.id) || isPinnedPitchSourcePage(slide)) {
      pitchSlideImages(slide).forEach(image => { if (image) claim(image); });
      return slide;
    }
    const marks = layoutPitchPage(deck, slide, index).marks.filter((mark): mark is ImageMark =>
      mark.kind === 'image' && !mark.logo);
    const topic = [topics?.get(slide.id), title].filter(Boolean).join(' ');
    // Each preview competes for public images, while its backups only compete with pages already in the deck and slots on this page.
    const usedBackups = options.templateFallbacks ? new Set(excluded) : used;
    function assign(image: PitchMedia | undefined, market?: string): PitchMedia | undefined {
      if (!image) return;
      const real = authorized.has(image.src);
      const owner = options.primaryPhotoPages?.get(image.src);
      if (real && (!owner || owner === slide.id) && unused(image.src)) return claim(image);
      if (real && slide.kind !== 'cover') {
        const alternative = options.authorizedAlternatives?.get(image.src)?.find(photo =>
          unused(photo.src) && (!options.primaryPhotoPages?.has(photo.src) || options.primaryPhotoPages.get(photo.src) === slide.id)
          && isPlausiblePitchImage(photo.src) && !isMediaImageUrl(photo.src));
        // If a building has only one cleared photo, it can appear on both property pages.
        return claim(alternative ?? image);
      }
      const replaceable = real || localArt.has(image.src) || isMediaImageUrl(image.src);
      if (!replaceable) return unused(image.src) ? claim(image) : undefined;
      const mark = marks.find(mark => mark.media.src === image.src);
      const query = pitchMediaSearch(slide, deck, mark, topic, market);
      const available = assets.filter(asset => unused(asset.publicUrl));
      const matchingMarket = market && available.filter(asset => asset.submarkets.some(name => mediaTermsMatch(market, name)));
      const preferred = query.safeZone
        ? available.filter(asset => asset.tone === 'dark' && (asset.safeZone === 'left' || asset.safeZone === 'bottom'))
        : Array.isArray(query.tone) ? available.filter(asset => asset.tone !== 'dark') : available;
      const find = (pool: readonly MediaAsset[], preferences: MediaSearch) => searchMediaCatalog(pool, { ...preferences, limit: 1 })[0];
      const asset = (matchingMarket && find(matchingMarket, query)) || find(preferred, query) || find(available, query)
        || find(available, { ...query, category: market ? ['beijing-submarkets', 'architecture-details'] : undefined });
      const originalFallback = localArt.has(image.src) && !authorized.has(image.src) ? image
        : allowedBackups.find(photo => photo.src === image.fallbackSrc);
      const availableBackup = (src: string) => !usedBackups.has(pitchMediaIdentity(src));
      const fallback = (originalFallback && availableBackup(originalFallback.src) ? originalFallback
        : allowedBackups.find(photo => availableBackup(photo.src)))
        ?? (options.templateFallbacks ? originalFallback ?? allowedBackups[0] : undefined);
      if (fallback) usedBackups.add(pitchMediaIdentity(fallback.src));
      if (!asset) return fallback && pitchMediaSchema.parse(fallback);
      return claim(pitchMediaFromAsset(asset, deck.language, fallback));
    }
    if (slide.kind === 'property-gallery' || slide.kind === 'dual-showcase') {
      return { ...slide, properties: slide.properties.map(property => {
        const market = 'submarket' in property ? property.submarket : property.facts.find(({ label }) => /商圈|submarket/i.test(label))?.value;
        return { ...property, image: assign(property.image, market) };
      }) } as PitchSlide;
    }
    if (slide.kind === 'monograph-spread') {
      return { ...slide, image: assign(slide.image, slide.positioning), detailLeft: assign(slide.detailLeft), detailRight: assign(slide.detailRight) };
    }
    if (slide.kind === 'freeform') {
      return slide.images?.length ? { ...slide, images: slide.images.flatMap(image => assign(image) ?? []) } : slide;
    }
    const implicit = marks.find(mark => localArt.has(mark.media.src))?.media;
    if ('image' in slide || implicit) {
      const image = 'image' in slide ? slide.image : undefined;
      const market = slide.kind === 'spotlight' ? slide.facts.find(({ label }) => /商圈|submarket/i.test(label))?.value : undefined;
      const assigned = assign(image ?? implicit, market);
      if (slide.kind === 'spotlight' && image && !assigned) return { ...slide, variant: 'data-only', image: undefined };
      return { ...slide, image: assigned } as PitchSlide;
    }
    return slide;
  };
}

export function assignDeckMedia(deck: PitchDeck, options: DeckMediaOptions): PitchDeck {
  const keepPageIds = new Set(options.keepPageIds);
  const pinned = deck.slides.filter(slide => keepPageIds.has(slide.id) || isPinnedPitchSourcePage(slide));
  const excluded = [...options.excludeUrls ?? [], ...pinned.flatMap(pitchSlideImageUrls)];
  const preferred = new Map(options.primaryPhotoPages);
  const authorized = new Set(options.authorizedUrls);
  for (const slide of deck.slides) {
    if (slide.kind === 'cover' || keepPageIds.has(slide.id)) continue;
    for (const image of pitchSlideImages(slide)) {
      if (image && authorized.has(image.src) && !preferred.has(image.src)) preferred.set(image.src, slide.id);
    }
  }
  const assign = createDeckMediaAssigner({ ...options, primaryPhotoPages: preferred, keepPageIds, excludeUrls: excluded });
  return { ...deck, slides: deck.slides.map((slide, index) => assign(slide, deck, index)) };
}

function hasPrimaryImageSlot(slide: PitchSlide): slide is Extract<PitchSlide, { image?: PitchMedia }> {
  switch (slide.kind) {
    case 'cover': case 'agenda': case 'executive-summary': case 'monograph-spread':
    case 'closing-contact': case 'spotlight': case 'chapter-divider': case 'case-study': case 'project-highlights':
      return true;
    default:
      return false;
  }
}

export function pitchMediaBlockPaths(slide: PitchSlide) {
  if (slide.kind === 'freeform') return slide.images?.map((_, index) => `images.${index}`) ?? [];
  if (slide.kind === 'property-gallery' || slide.kind === 'dual-showcase') return slide.properties.map((_, index) => `properties.${index}.image`);
  if (slide.kind === 'monograph-spread') return ['image', 'detailLeft', 'detailRight'];
  return hasPrimaryImageSlot(slide) ? ['image'] : [];
}

export function pitchMediaBlock(slide: PitchSlide, path: string) {
  const property = /^properties\.(0|[1-9]\d*)\.image$/.exec(path);
  if (property && (slide.kind === 'property-gallery' || slide.kind === 'dual-showcase')) {
    const index = Number(property[1]);
    const item = slide.properties[index];
    if (!item) return;
    const market = 'submarket' in item ? item.submarket : item.facts.find(fact => /商圈|submarket/i.test(fact.label))?.value;
    return { image: item.image, building: item.name, market, replace: (image: PitchMedia): PitchSlide => ({ ...slide,
      properties: slide.properties.map((candidate, i) => i === index ? { ...candidate, image } : candidate) } as PitchSlide) };
  }
  if (slide.kind === 'freeform') {
    const match = /^images\.(0|[1-9]\d*)$/.exec(path);
    const index = match ? Number(match[1]) : -1;
    const image = slide.images?.[index];
    if (image) return { image, replace: (replacement: PitchMedia): PitchSlide => ({ ...slide,
      images: slide.images?.map((item, i) => index === i ? replacement : item) }) };
  }
  if (slide.kind === 'monograph-spread' && (path === 'detailLeft' || path === 'detailRight')) {
    if (slide[path]) return { image: slide[path], building: slide.title,
      replace: (image: PitchMedia): PitchSlide => ({ ...slide, [path]: image }) };
  }
  if (path !== 'image' || !hasPrimaryImageSlot(slide)) return;
  const building = slide.kind === 'spotlight' ? slide.buildingName
    : slide.kind === 'project-highlights' ? slide.projectName : slide.kind === 'monograph-spread' ? slide.title : undefined;
  const market = slide.kind === 'spotlight' ? slide.facts.find(fact => /商圈|submarket/i.test(fact.label))?.value : undefined;
  return { image: slide.image, building, market, replace: (image: PitchMedia): PitchSlide => ({ ...slide, image }) };
}

export function recommendPitchBlockMedia(deck: PitchDeck, slide: PitchSlide, path: string, assets: readonly MediaAsset[],
  realPhotos: readonly PitchMedia[]): PitchSlide | undefined {
  const block = pitchMediaBlock(slide, path);
  if (!block) return;
  const index = deck.slides.findIndex(page => page.id === slide.id);
  const marks = layoutPitchPage(deck, slide, index).marks.filter((mark): mark is ImageMark => mark.kind === 'image' && !mark.logo);
  // A single-photo layout can show a default even when its image field is absent from the draft.
  const implicit = !block.image && path === 'image' && slide.kind !== 'monograph-spread';
  const mark = implicit && marks.length === 1 ? marks[0]
    : marks.find(mark => mark.media === block.image) ?? marks.find(mark => mark.media.src === block.image?.src);
  if (implicit && !mark) return;
  const used = new Set(deck.slides.flatMap(pitchSlideImageUrls).map(pitchMediaIdentity));
  const available = (src: string) => !used.has(pitchMediaIdentity(src)) && isPlausiblePitchImage(src);
  const real = realPhotos.find(photo => available(photo.src) && !photo.illustrative && !isMediaImageUrl(photo.src));
  if (real) return block.replace(real);
  // Retain a current building photo when the authorized catalog has no alternative for that building.
  if (block.building && block.image && !block.image.illustrative && !isMediaImageUrl(block.image.src)
    && !localArt.has(block.image.src)) return;
  const publicSlide = { ...slide, title: publicPitchModelText(slide.title, true),
    subtitle: slide.subtitle ? publicPitchModelText(slide.subtitle, true) : undefined };
  const search = pitchMediaSearch(publicSlide, deck, mark, '', block.market && publicPitchModelText(block.market, true));
  const pool = assets.filter(asset => available(asset.publicUrl));
  const asset = searchMediaCatalog(pool, { ...search, limit: 1 })[0];
  if (asset) return block.replace({ ...pitchMediaFromAsset(asset, deck.language), illustrative: true });
}
