import { projectionDenial } from '@/src/lib/server/impersonationGuard';
import { printSharedDeck } from '@/src/lib/pitch-v2/print-slides';
import { readV2ClientShare } from '@/src/lib/pitch-shared/workspace/sharing-v2';
import { pitchSharePath } from '@/src/lib/pitch-shared/workspace/shareLink';

const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const denied = () => new Response(null, { status: 403, headers });

export async function GET(request: Request, { params }: { params: Promise<{ shareId: string }> }) {
  const id = (await params).shareId.toLowerCase();
  if (!pitchSharePath(id) || await projectionDenial(request)) return denied();
  try {
    const snapshot = await readV2ClientShare(id, request);
    if (snapshot?.status !== 'ready' || !snapshot.allowPdf) return denied();
    const bytes = await printSharedDeck(snapshot.deck);
    const check = await readV2ClientShare(id, request);
    if (check?.status !== 'ready' || !check.allowPdf) return denied();
    if (Date.parse(snapshot.expiresAt) <= Date.now()) return denied();
    return new Response(new Uint8Array(bytes), { headers: {
      ...headers, 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="presentation.pdf"',
    } });
  } catch { return new Response(null, { status: 503, headers }); }
}
