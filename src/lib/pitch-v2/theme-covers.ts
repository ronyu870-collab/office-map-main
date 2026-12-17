import { colliersDefaultMedia } from '@/src/lib/presentation/colliers-brand';
import { isNonOfficePitchScenario } from './scenarios';
import { designSpec } from '../shared-intelligence/design/spec';
import { pitchMediaFallback, pitchMediaIdentity, pitchSlideImages } from './image-source';
import { pitchMediaCatalog } from './media-catalog';
import { isPinnedPitchSourcePage } from './source-replay';
import type { PitchDeck, PitchMedia, PitchSlide, PitchThemeId } from './types';
import type { PitchLanguage } from './locale';

type Cover = Extract<PitchSlide, { kind: 'cover' }>;
interface CoverStyle {
  name: string;
  variant: Cover['variant'];
  photo: string;
  zh: string;
  en: string;
  focalX: number;
  focalY: number;
}

// IDs remain stable for saved decks. Photos are offline copies of the named library assets.
export const pitchCoverStyles = {
  'colliers-official': { name: designSpec.themes['colliers-official'].name, variant: 'colliers-editorial', photo: 'beijing-submarkets-003',
    zh: '晨光中的玻璃幕墙楼群', en: 'Glass towers in the morning light', focalX: 56, focalY: 43 },
  'warm-atelier': { name: designSpec.themes['warm-atelier'].name, variant: 'atelier-editorial', photo: 'architecture-details-002',
    zh: '拉丝古铜入口门厅', en: 'Brushed bronze entry vestibule', focalX: 60, focalY: 47 },
  'pine-editorial': { name: designSpec.themes['pine-editorial'].name, variant: 'editorial-split', photo: 'esg-sustainability-003',
    zh: '带绿化的自然采光中庭', en: 'Naturally lit planted atrium', focalX: 48, focalY: 43 },
  'obsidian-bronze': { name: designSpec.themes['obsidian-bronze'].name, variant: 'architectural-frame', photo: 'cover-hero-005',
    zh: '玄武岩总部入口', en: 'Basalt-clad headquarters entrance', focalX: 76, focalY: 54 },
  'swiss-slate': { name: designSpec.themes['swiss-slate'].name, variant: 'editorial-split', photo: 'architecture-details-004',
    zh: '带竖纹石材的接待大堂', en: 'Ribbed stone reception lobby', focalX: 69, focalY: 54 },
  'executive-navy': { name: designSpec.themes['executive-navy'].name, variant: 'colliers-midnight', photo: 'cover-hero-002',
    zh: '河湾暮色中的商务楼群', en: 'Office towers past a river bend at dusk', focalX: 66, focalY: 33 },
  'modern-slate': { name: designSpec.themes['modern-slate'].name, variant: 'editorial-split', photo: 'industry-tech-ai-005',
    zh: '无牌硬件创新展厅', en: 'Unbranded hardware showroom', focalX: 63, focalY: 60 },
  'architectural-stone': { name: designSpec.themes['architectural-stone'].name, variant: 'architectural-frame', photo: 'industry-finance-law-001',
    zh: '律所浅大理石接待厅', en: 'Limestone and marble law firm reception', focalX: 59, focalY: 60 },
  'colliers-ink': { name: designSpec.themes['colliers-ink'].name, variant: 'atelier-editorial', photo: 'industry-life-consumer-001',
    zh: '医药研发办公复合空间', en: 'Pharmaceutical research office and clean workspace', focalX: 64, focalY: 47 },
  'warm-editorial': { name: designSpec.themes['warm-editorial'].name, variant: 'atelier-editorial', photo: 'functional-general-004',
    zh: '学生走过现代校园连廊', en: 'Students walking in a university gallery', focalX: 50, focalY: 55 },
} as const satisfies Record<PitchThemeId, CoverStyle>;

export function businessArtwork(kind: 'cover' | 'agenda' | 'chapter-divider' | 'closing-contact', language?: PitchLanguage): PitchMedia {
  const role = kind === 'cover' ? 'brand-3d-blue' : kind === 'closing-contact' ? 'closing-signature' : kind === 'chapter-divider' ? 'divider-light' : 'brand-rings';
  return { ...colliersDefaultMedia(role, language), origin: 'auto-library' };
}

export function themeCoverPhoto(theme: PitchThemeId, language?: PitchLanguage): PitchMedia {
  const style = pitchCoverStyles[theme];
  return { src: `/pitch-studio/theme-photography/${style.photo}.webp`,
    alt: language === 'en' ? style.en : style.zh, focalX: style.focalX, focalY: style.focalY, fit: 'cover' };
}

export function applyPitchTheme(deck: PitchDeck, themeId: PitchThemeId): PitchDeck {
  if (themeId === deck.themeId) return deck;
  if (isNonOfficePitchScenario(deck.scenario)) {
    return { ...deck, themeId, slides: deck.slides.map(slide => {
      if (slide.locked || isPinnedPitchSourcePage(slide) || slide.kind !== 'cover') return slide;
      const image = slide.image?.origin === 'client-upload' || slide.image?.origin === 'library-selection'
        ? slide.image : businessArtwork(slide.kind, deck.language);
      return { ...slide, variant: pitchCoverStyles[themeId].variant, image };
    }) };
  }
  const target = themeCoverPhoto(themeId, deck.language);
  const targetId = pitchMediaIdentity(target.src);
  const automatic = (slide: PitchSlide) => slide.kind === 'cover' && !slide.locked
    && !isPinnedPitchSourcePage(slide) && (!slide.image || slide.image.origin === 'auto-library'
      || (!slide.image.origin && slide.image.src.startsWith('/pitch-studio/theme-photography/')));
  const occupied = new Set(deck.slides.filter(slide => !automatic(slide)).flatMap(pitchSlideImages)
    .flatMap(image => image ? [pitchMediaIdentity(image.src)] : []));
  // Only an automatically illustrated closing page may yield its photo to the new cover.
  const slides = deck.slides.slice();
  if (occupied.has(targetId) && slides.some(automatic)) {
    const conflicts = slides.filter(slide => !automatic(slide) && pitchSlideImages(slide)
      .some(image => image && pitchMediaIdentity(image.src) === targetId));
    const [closing] = conflicts;
    if (conflicts.length === 1 && closing.kind === 'closing-contact' && !closing.locked
      && !isPinnedPitchSourcePage(closing) && closing.image?.origin === 'auto-library') {
      const fallback = pitchMediaFallback(closing.image);
      const backup = pitchMediaCatalog.find(photo => photo.src === fallback);
      if (backup && !occupied.has(pitchMediaIdentity(backup.src))) {
        const { src, alt, focalX, focalY } = backup;
        slides[slides.indexOf(closing)] = { ...closing, image: { src, alt, focalX, focalY, origin: 'auto-library' } };
        occupied.delete(targetId);
        occupied.add(pitchMediaIdentity(src));
      }
    }
  }
  return { ...deck, themeId, slides: slides.map(slide => {
    if (slide.kind !== 'cover' || slide.locked || isPinnedPitchSourcePage(slide)) return slide;
    const variant = pitchCoverStyles[themeId].variant;
    if (!automatic(slide)) return { ...slide, variant };
    const image = occupied.has(targetId) ? slide.image ?? themeCoverPhoto(deck.themeId, deck.language) : target;
    occupied.add(pitchMediaIdentity(image.src));
    return { ...slide, variant, image };
  }) };
}
