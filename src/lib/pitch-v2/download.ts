import { hasRestrictedPublishedPitchCopy, pitchSlideHasRestrictedData, unsafeClientCopy } from './published-copy';
import { requiresPitchSourceReplay } from './source-replay';
import { plainPitchText } from './emphasis';
import type { PitchDeck } from './types';
import { exportPitchV2Pdf } from '@/src/lib/pitch-v2/export-pdf';
import { exportPitchV2Pptx } from '@/src/lib/pitch-v2/export-pptx';
import { isPitchExportImageSource, pitchSlideImages, UnsafePitchImagePath } from './image-source';
const mime = {
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  pdf: 'application/pdf',
};
const noStore = { 'Cache-Control': 'no-store' };

function attachment(title: string, format: keyof typeof mime) {
  const cleaned = Array.from(title.normalize('NFC').replace(/[\p{Cc}\p{Cf}<>:"/\\|?*]/gu, '_')
    .replace(/^[. ]+|[. ]+$/g, '')).slice(0, 100).join('');
  const safe = cleaned || '客户提案';
  const ascii = safe.replace(/[^a-zA-Z0-9._ -]+/g, '-').replace(/^[. -]+|[. -]+$/g, '') || 'pitch';
  const encoded = encodeURIComponent(safe.toWellFormed()).replace(/['()*]/g, char =>
    '%' + char.charCodeAt(0).toString(16).toUpperCase(),
  );
  return `attachment; filename="${ascii}.${format}"; filename*=UTF-8''${encoded}.${format}`;
}

// Only personal, unbound decks qualify. Source-bound projects must use the
// approved project share path; no data receipt is stripped to make one eligible.
export function prepareClientFile(deck: PitchDeck): PitchDeck | undefined {
  if (requiresPitchSourceReplay(deck) || deck.privateBrief || deck.modelWithheld
    || unsafeClientCopy(deck.title) || hasRestrictedPublishedPitchCopy(deck.title)) return;
  const slides = deck.slides.map(page => {
    const copy = { ...page };
    delete copy.speakerNotes;
    return copy;
  });
  if (slides.some(page => unsafeClientCopy(page) || hasRestrictedPublishedPitchCopy(page) || pitchSlideHasRestrictedData(page))) return;
  return { title: deck.title, themeId: deck.themeId, language: deck.language, scenario: deck.scenario, tone: deck.tone, slides };
}

export async function renderDownload(deck: PitchDeck, format: 'pptx' | 'pdf') {
  const images = deck.slides.flatMap(pitchSlideImages);
  if (images.some(image => image && !isPitchExportImageSource(image.src))) {
    return Response.json({ error: '请使用工作台图库或上传 PNG、JPEG、WebP 图片。' }, { status: 400, headers: noStore });
  }
  try {
    const bytes = await (format === 'pptx' ? exportPitchV2Pptx(deck) : exportPitchV2Pdf(deck));
    return new Response(Uint8Array.from(bytes), {
      headers: {
        ...noStore,
        'Content-Type': mime[format],
        'Content-Disposition': attachment(plainPitchText(deck.title), format),
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    if (error instanceof UnsafePitchImagePath) {
      return Response.json({ error: '请使用工作台图库或上传 PNG、JPEG、WebP 图片。' }, { status: 400, headers: noStore });
    }
    return Response.json({ error: '方案导出失败，请检查图片后重试。' }, { status: 500, headers: noStore });
  }
}
