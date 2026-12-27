'use client';

import { PitchHandoffLink, usePitchHandoffEnabled } from '@/src/components/pitch-shared/PitchHandoffLink';
import type { ResearchEdition } from '@/src/config/quarterlyResearch';
import { publicationView, type PublicationUnit } from '@/src/lib/quarterly-research/readingView';
import base from '@/src/components/research-studio/reader/reader.module.css';

export function QuarterlyChartAction({ edition, unit, filters, subject }: {
  edition: ResearchEdition; unit: PublicationUnit; filters?: Record<string, string>; subject?: string;
}) {
  const enabled = usePitchHandoffEnabled();
  if (!enabled) return null;
  const view = publicationView(unit, filters);
  return <div className={base.row} data-publication-unit={unit}>
    {subject && <span>{subject}</span>}
    <PitchHandoffLink className={base.action} text="将此图加入提案"
      label={subject ? subject + '，将此图加入提案' : '将此图加入提案'}
      source={{ kind: 'quarterly-research', edition, view }} />
  </div>;
}
