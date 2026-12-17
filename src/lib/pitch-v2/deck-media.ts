import { mediaTermsMatch, searchMediaCatalog, type MediaAsset, type MediaCategory, type MediaSearch } from '@/src/lib/media-library/catalog';
import { isMediaImageUrl } from '@/src/lib/media-library/urls';
import { isPlausiblePitchImage, pitchMediaIdentity, pitchSlideImageUrls, pitchSlideImages } from './image-source';
import { matchPitchPhoto, pitchMediaCatalog, pitchMediaFromAsset } from './media-catalog';
import { isNonOfficePitchScenario } from './scenarios';
import { editorialPhotos } from './editorial-visuals';
import { isPinnedPitchSourcePage } from './source-replay';
import { layoutPitchPage, type PitchMark } from './themes';
import { businessArtwork, themeCoverPhoto } from './theme-covers';
import { pitchThemeIds, pitchMediaSchema, type PitchDeck, type PitchMedia, type PitchSlide } from './types';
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
const localArt = new Set([...pitchMediaCatalog.map(photo => photo.src), ...pitchThemeIds.map(id => themeCoverPhoto(id).src)]);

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

// A category can contain both campus recruiting halls and administrative office accessories.
function sceneDetail(text: string): RegExp | undefined {
  if (/校招|校园|招聘|人才培养|recruit|campus/i.test(text)) return /校园|学生|大学|培训|教室|campus|recruit|classroom|auditorium/i;
  if (/路演|宣讲|演示厅|roadshow/i.test(text)) return /路演|礼堂|讲座|阶梯|auditorium|presentation hall/i;
  if (/露台|屋顶|花园|terrace|roof garden/i.test(text)) return /屋顶|步道|花园|花径|露台|阳台|roof|terrace|garden/i;
  if (/办公层|办公样板|workstation|office floor/i.test(text)) return /工位|办公区|办公层|办公长桌|workstation|open.plan/i;
  if (/大堂|前台|门厅|lobby|reception/i.test(text)) return /大堂|入口|接待|门厅|lobby|reception/i;
  if (/软件|算法|敏捷|software|agile/i.test(text)) return /白板|工作坊|协作|站会|算力|whiteboard|workshop|standup/i;
  if (/研发设备|测试台|电池系统|电驱系统|实验台|test bench|prototype/i.test(text)) return /设备|样品|样件|试验|测试|机械臂|硬件|hardware|prototype/i;
}

function pitchMediaSearch(slide: PitchSlide, deck: PitchDeck, mark: ImageMark | undefined, topic: string, market?: string): MediaSearch {
  const shell = slide.kind === 'cover' || slide.kind === 'chapter-divider';
  const dark = darkSurface(mark?.shade ?? mark?.background) || /^(colliers-(midnight|horizon|signature)|dark-|full-bleed-hero)/.test(slide.variant);
  const keywords = [topic, slide.title, slide.subtitle].filter(Boolean).join(' ').slice(0, 500);
  function subject(text: string): readonly MediaCategory[] | undefined {
    if (/露台|屋顶|花园|可持续|绿色|低碳|ESG|LEED|terrace|garden/i.test(text)) return ['esg-sustainability'];
    if (/大堂|入口|门厅|幕墙|lobby|facade/i.test(text)) return ['architecture-details', 'workplace-interior'];
    if (/路演|会议室|办公层|样板|接待|boardroom|interior/i.test(text)) return ['workplace-interior'];
    if (/校招|招聘|人力|培训|组织|人才|行政|\bHR\b|recruit|talent/i.test(text)) return ['functional-general', 'corporate-business'];
    if (/医药|医疗|实验室|生命科学|消费|life.science|pharma|consumer/i.test(text)) return ['industry-life-consumer'];
    if (/科技|技术|人工智能|互联网|新能源|研发|算力|产品|\bAI\b|technology|engineering/i.test(text)) return ['industry-tech-ai'];
    if (/经营|盈利|利润|营收|金融|财务|预算|律所|法律|资管|finance|legal|profit|revenue/i.test(text)) return ['industry-finance-law'];
    if (/北京商圈|子市场|国贸|丽泽|望京|中关村|submarket/i.test(text)) return ['beijing-submarkets', 'urban-transit-macro'];
    if (/宏观|交通|地铁|通勤|transit|metro/i.test(text)) return ['urban-transit-macro'];
    return undefined;
  }
  const semantic = subject(topic.split(' · ')[0]) ?? subject(slide.title) ?? subject(keywords);
  const functionalCover = isNonOfficePitchScenario(deck.scenario) && !dark && semantic?.some(category => category.startsWith('industry-') || category === 'functional-general');
  const category: MediaCategory | readonly MediaCategory[] =
    slide.kind === 'cover' ? functionalCover ? semantic! : 'cover-hero'
      : slide.kind === 'chapter-divider' ? 'chapter-divider'
        : slide.kind === 'closing-contact' || slide.kind === 'agenda' ? ['corporate-business', 'functional-general']
          : market || slide.kind === 'spotlight' ? ['beijing-submarkets', 'architecture-details']
            : semantic ?? ['workplace-interior', 'architecture-details', 'corporate-business'];
  return {
    category, module: 'ppt-studio', scenario: deck.scenario,
    slideUse: slide.kind === 'cover' ? 'cover' : slide.kind === 'chapter-divider' ? 'divider'
      : slide.kind === 'closing-contact' ? 'closing' : slide.kind === 'agenda' ? 'banner' : 'card',
    submarket: market ?? keywords, industry: keywords, keywords, aspect: nearestAspect(mark),
    tone: dark ? 'dark' : ['light', 'warm', 'neutral'],
    ...(dark && shell && { safeZone: ['left', 'bottom'] as const }),
  };
}

function businessSubject(asset: MediaAsset) {
  return (asset.category === 'functional-general' || asset.category === 'corporate-business' || asset.category.startsWith('industry-'))
    && !/写字楼|办公楼|玻璃幕墙|大堂|商圈|楼群|天际线|CBD|tower|skyline|facade|façade|office building|lobby/i.test(asset.altZh + ' ' + asset.altEn);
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
    if (slide.locked || keepPageIds?.has(slide.id) || isPinnedPitchSourcePage(slide)) {
      pitchSlideImages(slide).forEach(image => { if (image) claim(image); });
      return slide;
    }
    const business = isNonOfficePitchScenario(deck.scenario);
    if (business && (slide.kind === 'cover' || slide.kind === 'agenda' || slide.kind === 'chapter-divider' || slide.kind === 'closing-contact')) {
      if (slide.image?.origin === 'client-upload' || slide.image?.origin === 'library-selection') return slide;
      const art = businessArtwork(slide.kind, deck.language);
      if (slide.kind === 'chapter-divider' && (slide.variant !== 'colliers-light' && slide.variant !== 'colliers-midnight' || !unused(art.src))) {
        return slide.image ? { ...slide, image: undefined } : slide;
      }
      return { ...slide, image: claim(art) };
    }
    const pool = business ? assets.filter(businessSubject) : assets;
    const marks = layoutPitchPage(deck, slide, index).marks.filter((mark): mark is ImageMark =>
      mark.kind === 'image' && !mark.logo);
    const topic = [topics?.get(slide.id), title].filter(Boolean).join(' ');
    // Each preview competes for public images, while its backups only compete with pages already in the deck and slots on this page.
    const usedBackups = options.templateFallbacks ? new Set(excluded) : used;
    let pageTone: MediaAsset['tone'] | undefined;
    function assign(image: PitchMedia | undefined, market?: string, caption?: string): PitchMedia | undefined {
      if (!image) return;
      const real = authorized.has(image.src);
      const owner = options.primaryPhotoPages?.get(image.src);
      if (real && slide.kind !== 'cover' && (!owner || owner === slide.id) && unused(image.src)) return claim(image);
      if (real && slide.kind !== 'cover') {
        const alternative = options.authorizedAlternatives?.get(image.src)?.find(photo =>
          unused(photo.src) && (!options.primaryPhotoPages?.has(photo.src) || options.primaryPhotoPages.get(photo.src) === slide.id)
          && isPlausiblePitchImage(photo.src) && !isMediaImageUrl(photo.src));
        return alternative ? claim(alternative) : undefined;
      }
      // A stock image is never evidence of a specific building.
      if (slide.kind === 'spotlight' || (!options.templateFallbacks && (
        slide.kind === 'dual-showcase' || slide.kind === 'property-gallery' || slide.kind === 'monograph-spread'
        || slide.kind === 'project-highlights'))) return;
      const replaceable = real || localArt.has(image.src) || isMediaImageUrl(image.src);
      if (!replaceable) return unused(image.src) ? claim(image) : undefined;
      const mark = marks.find(mark => mark.media.src === image.src);
      const query = pitchMediaSearch(slide, deck, mark, [caption ?? slide.title, topic].join(' · '), market);
      const available = pool.filter(asset => unused(asset.publicUrl));
      const matchingMarket = market && available.filter(asset => asset.submarkets.some(name => mediaTermsMatch(market, name)));
      const preferred = query.safeZone
        ? available.filter(asset => asset.tone === 'dark' && (asset.safeZone === 'left' || asset.safeZone === 'bottom'))
        : Array.isArray(query.tone) ? available.filter(asset => asset.tone !== 'dark') : available;
      const find = (pool: readonly MediaAsset[], preferences: MediaSearch) => searchMediaCatalog(pool, { ...preferences, limit: 1 })[0];
      const light = pageTone && available.filter(asset => asset.tone === pageTone);
      const detail = sceneDetail(caption ?? slide.title) ?? sceneDetail(topic);
      const scenes = detail && (light || preferred).filter(asset => detail.test(asset.altZh + ' ' + asset.altEn));
      const asset = (scenes && find(scenes, query)) || (light && find(light, query))
        || (business && light && find(light, { ...query, category: undefined })) || (matchingMarket && find(matchingMarket, query)) || find(preferred, query) || find(available, query)
        || find(available, { ...query, category: market ? ['beijing-submarkets', 'architecture-details'] : undefined });
      if (business) {
        if (!asset) return;
        pageTone ??= asset.tone;
        return claim({ ...pitchMediaFromAsset(asset, deck.language), origin: 'auto-library' });
      }
      const originalFallback = localArt.has(image.src) && !authorized.has(image.src) ? image
        : allowedBackups.find(photo => photo.src === image.fallbackSrc);
      const availableBackup = (src: string) => !usedBackups.has(pitchMediaIdentity(src));
      const fallback = (originalFallback && availableBackup(originalFallback.src) ? originalFallback
        : allowedBackups.find(photo => availableBackup(photo.src)))
        ?? (options.templateFallbacks ? originalFallback ?? allowedBackups[0] : undefined);
      if (fallback) usedBackups.add(pitchMediaIdentity(fallback.src));
      if (!asset) return fallback && pitchMediaSchema.parse(fallback);
      pageTone ??= asset.tone;
      return claim({ ...pitchMediaFromAsset(asset, deck.language, fallback ?? originalFallback ?? allowedBackups[0]), origin: 'auto-library' });
    }
    if (slide.kind === 'property-gallery' || slide.kind === 'dual-showcase') {
      return { ...slide, properties: slide.properties.map(property => {
        const market = 'submarket' in property ? property.submarket : property.facts.find(({ label }) => /商圈|submarket/i.test(label))?.value;
        const reference = property.image ?? (options.templateFallbacks
          ? { ...matchPitchPhoto({ scenario: deck.scenario, submarket: market, use: 'market' }), illustrative: true }
          : undefined);
        return { ...property, image: assign(reference, market, property.name) };
      }) } as PitchSlide;
    }
    if (slide.kind === 'monograph-spread') {
      return { ...slide, image: assign(slide.image, slide.positioning), detailLeft: assign(slide.detailLeft), detailRight: assign(slide.detailRight) };
    }
    if (slide.kind === 'freeform') {
      const gallery = slide.variant === 'photo-essay' || slide.variant === 'photo-comparison';
      if (gallery) {
        // Choose the lighting across all slots before the first photo commits the page to a tone.
        const remaining = pool.filter(asset => unused(asset.publicUrl));
        const candidates = slide.sections.map(section => {
          const { category } = pitchMediaSearch(slide, deck, undefined, section.heading + ' · ' + topic);
          const detail = sceneDetail(section.heading);
          return remaining.filter(asset => (!category || (Array.isArray(category) ? category.includes(asset.category) : asset.category === category))
            && (!detail || detail.test(asset.altZh + ' ' + asset.altEn)));
        });
        const tones = ['neutral', 'warm', 'light'] as const;
        const coverage = (tone: MediaAsset['tone']) => candidates.filter(group => group.some(asset => asset.tone === tone)).length;
        pageTone = [...tones].sort((a, b) => coverage(b) - coverage(a))[0];
      }
      const slots = gallery ? editorialPhotos(slide.sections.length, business) : slide.variant === 'decision-hero' ? editorialPhotos(1, business) : [];
      const images = slots.length ? slots.map((fallback, i) => slide.images?.[i] ?? fallback) : slide.images;
      return images?.length ? { ...slide, images: images.flatMap((image, i) => assign(image, undefined, gallery ? slide.sections[i].heading : undefined) ?? []) } : slide;
    }
    if (slide.kind === 'spotlight' && !slide.image) return { ...slide, variant: 'data-only' };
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
  const pinned = deck.slides.filter(slide => slide.locked || keepPageIds.has(slide.id) || isPinnedPitchSourcePage(slide));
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
    case 'key-points': return slide.variant === 'photo-points';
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
  if (implicit && !mark && !block.building) return;
  const used = new Set(deck.slides.flatMap(pitchSlideImageUrls).map(pitchMediaIdentity));
  const available = (src: string) => !used.has(pitchMediaIdentity(src)) && isPlausiblePitchImage(src);
  const real = realPhotos.find(photo => available(photo.src) && !photo.illustrative && !isMediaImageUrl(photo.src));
  if (real) return block.replace(real);
  if (block.building) {
    if (slide.kind === 'spotlight' && block.image?.illustrative) return { ...slide, variant: 'data-only', image: undefined };
    return;
  }
  const publicSlide = { ...slide, title: publicPitchModelText(slide.title, true),
    subtitle: slide.subtitle ? publicPitchModelText(slide.subtitle, true) : undefined };
  const sibling = pitchSlideImages(slide).find(photo => photo && photo.src !== block.image?.src && isMediaImageUrl(photo.src));
  const tone = sibling && assets.find(asset => asset.publicUrl === sibling.src)?.tone;
  const caption = slide.kind === 'freeform' && path.startsWith('images.') ? slide.sections[Number(path.slice(7))]?.heading : undefined;
  const search = pitchMediaSearch(publicSlide, deck, mark, [caption, deck.title].filter(Boolean).join(' · '), block.market && publicPitchModelText(block.market, true));
  const pool = assets.filter(asset => available(asset.publicUrl) && (!isNonOfficePitchScenario(deck.scenario) || businessSubject(asset)));
  const asset = (tone && searchMediaCatalog(pool.filter(asset => asset.tone === tone), { ...search, limit: 1 })[0]) || searchMediaCatalog(pool, { ...search, limit: 1 })[0];
  if (asset) return block.replace({ ...pitchMediaFromAsset(asset, deck.language), illustrative: true });
}
