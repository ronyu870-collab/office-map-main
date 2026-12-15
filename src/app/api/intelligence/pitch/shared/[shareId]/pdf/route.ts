import { printSharedDeck } from '@/src/lib/pitch-v2/print-slides';
import type { PresentationDeck } from '@/src/lib/pitch-v2/presentation';
import sharp from 'sharp';
import { PDFDocument } from 'pdf-lib';
import { readV2ClientShare } from '@/src/lib/pitch-shared/workspace/sharing-v2';
import { pitchSharePath } from '@/src/lib/pitch-shared/workspace/shareLink';
import { pitchCanvas } from '@/src/lib/pitch-v2/themes';

const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const denied = () => new Response(null, { status: 403, headers });

export async function GET(request: Request, { params }: { params: Promise<{ shareId: string }> }) {
  const id = (await params).shareId.toLowerCase();
  if (!pitchSharePath(id)) return denied();
  try {
    const snapshot = await readV2ClientShare(id, request);
    if (snapshot?.status !== 'ready' || !snapshot.allowPdf) return denied();
    const bytes = await printSharedDeck(snapshot.deck).catch(error => {
      if (!(error instanceof Error && error.message === 'CHROME_NOT_INSTALLED')) throw error;
      return drawSnapshot(snapshot.deck);
    });
    const check = await readV2ClientShare(id, request);
    if (check?.status !== 'ready' || !check.allowPdf) return denied();
    if (Date.parse(snapshot.expiresAt) <= Date.now()) return denied();
    return new Response(new Uint8Array(bytes), { headers: {
      ...headers, 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="presentation.pdf"',
    } });
  } catch { return new Response(null, { status: 503, headers }); }
}

async function drawSnapshot(deck: PresentationDeck) {
  const doc = await PDFDocument.create();
  const { width, height } = pitchCanvas;
  for (const { marks: [mark] } of deck.slides) {
    if (mark.kind !== 'image') throw Error('INVALID_SHARED_PAGE');
    const data = Buffer.from(mark.media.src.split(',')[1], 'base64');
    const png = await sharp(data, { limitInputPixels: 8_000_000 }).png().toBuffer();
    doc.addPage([width, height]).drawImage(await doc.embedPng(png), { x: 0, y: 0, width, height });
  }
  return doc.save();
}
