'use client';

import { useSearchParams } from 'next/navigation';
import { CommunicationBoard } from '@/src/components/CommunicationBoard';
import { NoticeBanner } from '@/src/components/NoticeBanner';
import styles from './HomeWorkspace.module.css';

export type HomeTeamActivityProps = { userEmail: string; userName: string };

export function HomeTeamActivity({ userEmail, userName }: HomeTeamActivityProps) {
  const messageId = Number(useSearchParams().get('message'));
  return (
    <div className={styles.activityGrid}>
      <NoticeBanner />
      {userEmail && <div className={styles.communication}>
        <CommunicationBoard userEmail={userEmail} userName={userName} messageId={Number.isSafeInteger(messageId) && messageId > 0 ? messageId : undefined} />
      </div>}
    </div>
  );
}
