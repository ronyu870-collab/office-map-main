'use client';

import type * as React from 'react';
import { useSearchParams } from 'next/navigation';
import { CommunicationBoard } from '@/src/components/CommunicationBoard';
import { NoticeBanner } from '@/src/components/NoticeBanner';
import styles from './HomeWorkspace.module.css';

export type HomeTeamActivityProps = {
  feedbackTrigger?: React.ReactNode;
  userEmail: string;
  userName: string;
};

export function HomeTeamActivity({ feedbackTrigger, userEmail, userName }: HomeTeamActivityProps) {
  const messageId = Number(useSearchParams().get('message'));
  return (
    <div className={styles.activityGrid}>
      <div className={styles.noticeCard}>
        <NoticeBanner />
      </div>
      {userEmail && <div className={styles.communicationCard}>
        <CommunicationBoard
          userEmail={userEmail}
          userName={userName}
          headerExtra={feedbackTrigger}
          messageId={Number.isSafeInteger(messageId) && messageId > 0 ? messageId : undefined}
        />
      </div>}
    </div>
  );
}
