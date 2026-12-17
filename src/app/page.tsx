import type { Metadata } from 'next';
import { PitchHandoffProvider } from '@/src/components/pitch-shared/PitchHandoffLink';
import { HomeWorkspace } from '@/src/components/home/HomeWorkspace';
import { anonymousHomeBootstrap } from '@/src/components/home/anonymousHomeBootstrap';
import { BRAND_TITLE, formatDocumentTitle } from '@/src/lib/pageTitle';

export const metadata: Metadata = {
  title: formatDocumentTitle('主页', BRAND_TITLE),
};

export default function LobbyPage() {
  return (
    <>
      <PitchHandoffProvider analysisReplay>
        <HomeWorkspace pitchStudioVisible />
      </PitchHandoffProvider>
      {/* This parser-time redirect intentionally runs before Next's client bootstrap. */}
      {/* eslint-disable-next-line @next/next/no-sync-scripts */}
      <script dangerouslySetInnerHTML={{ __html: anonymousHomeBootstrap() }} />
    </>
  );
}
