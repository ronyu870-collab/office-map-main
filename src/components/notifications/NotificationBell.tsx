'use client';

import { Bell, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import useSWR from 'swr';
import { useAppSession } from '@/src/components/SessionProvider';
import { useImpersonation } from '@/src/contexts/ImpersonationContext';
import { supabase } from '@/src/services/supabaseClient';
import styles from './NotificationBell.module.css';

type Notification = {
  id: string;
  category: 'quarter_open' | 'admin_override' | 'lease_transfer_mention' | 'admin_feedback' | 'tour_request' | 'lease_expiry_assignment';
  title: string;
  summary: string | null;
  target_href: string;
  created_at: string;
  is_read: boolean;
  quarter_buildings?: { id: string; name: string; target_href: string }[] | null;
};
type Receipt = { id: string } | { all: true };
type Inbox = { notifications: Notification[]; unreadCount: number };

const clock = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
});

async function requestInbox(token: string, admin: boolean, receipt?: Receipt) {
  const response = await fetch('/api/notifications', {
    method: !receipt ? 'GET' : 'id' in receipt ? 'PATCH' : 'POST',
    headers: { Authorization: 'Bearer ' + token, ...(receipt && { 'Content-Type': 'application/json' }) },
    cache: 'no-store',
    body: receipt && JSON.stringify(receipt),
  });
  if (!receipt && [401, 403].includes(response.status)) return [];
  if (!response.ok) throw new Error('提醒暂时无法同步');
  const data: Inbox = await response.json();
  // The RPC pages unread rows first. Sort the visible page chronologically across read states.
  return data.notifications
    .filter(item => (admin || item.category !== 'admin_feedback') && /^\/(?![\\/])/.test(item.target_href))
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}

export function NotificationBell() {
  const { session, status } = useAppSession();
  const { isImpersonating, targetUserId } = useImpersonation();
  const token = session?.session?.access_token;
  if (!token || status !== 'authenticated' || !session || session.user.app_metadata?.must_change_password
      || isImpersonating || targetUserId || session.session.user.id !== session.user.id) return null;
  const identity = JSON.stringify([session.user.id, session.sessionId, session.role]);
  return <PersonalBell key={identity} identity={identity} token={token} userId={session.user.id} admin={session.role === 'admin'} />;
}

function PersonalBell({ identity, token, userId, admin }: { identity: string; token: string; userId: string; admin: boolean }) {
  const router = useRouter();
  const panelId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const { data, error, mutate } = useSWR(['/api/notifications', identity], () => requestInbox(token, admin), {
    refreshInterval: 60_000, revalidateOnFocus: true, shouldRetryOnError: false,
  });
  const unread = data?.some(item => !item.is_read);
  useEffect(() => {
    const refresh = () => { void mutate(); };
    window.addEventListener('colliers:mentions-changed', refresh);
    const channel = typeof supabase.channel === 'function'
      ? supabase.channel('user-notifications:' + userId + ':' + panelId)
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'user_notifications', filter: 'user_id=eq.' + userId }, () => mutate())
        .subscribe()
      : null;
    return () => {
      window.removeEventListener('colliers:mentions-changed', refresh);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [mutate, panelId, userId]);

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const anchor = trigger.current?.getBoundingClientRect();
      const box = panel.current;
      if (!anchor || !box) return;
      const header = trigger.current?.closest('header');
      const headerRect = header?.getBoundingClientRect();
      const docked = Boolean(headerRect && headerRect.bottom > 0);
      const mobileFlush = docked && window.innerWidth <= 640;
      box.dataset.docked = docked ? 'true' : 'false';
      box.dataset.mobileFlush = mobileFlush ? 'true' : 'false';
      const desiredTop = docked ? headerRect!.bottom : anchor.bottom + 8;
      const top = Math.max(0, Math.min(desiredTop, window.innerHeight - 180));
      box.style.top = top + 'px';
      if (mobileFlush) {
        box.style.left = '0px';
      } else {
        box.style.left = Math.max(12, Math.min(anchor.right - box.offsetWidth, window.innerWidth - box.offsetWidth - 12)) + 'px';
      }
      box.style.maxHeight = 'calc(100dvh - ' + (top + (mobileFlush ? 0 : 12)) + 'px)';
    };
    const outside = (event: Event) => {
      if (!trigger.current?.contains(event.target as Node) && !panel.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setOpen(false); trigger.current?.focus(); }
    };
    place();
    panel.current?.focus({ preventScroll: true });
    window.addEventListener('resize', place);
    document.addEventListener('scroll', place, true);
    document.addEventListener('keydown', escape);
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    return () => {
      window.removeEventListener('resize', place);
      document.removeEventListener('scroll', place, true);
      document.removeEventListener('keydown', escape);
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
    };
  }, [open]);

  async function mark(item?: Notification, href = item?.target_href) {
    if (pending) return;
    setFailed(false);
    setPending(true);
    try {
      if (!item?.is_read) {
        await mutate(requestInbox(token, admin, item ? { id: item.id } : { all: true }), { revalidate: false });
        if (!trigger.current) return;
        if (!item || item.category === 'lease_transfer_mention') window.dispatchEvent(new Event('colliers:inbox-read'));
      }
      if (href) {
        setOpen(false);
        router.push(href);
      }
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }

  function openNotification(event: MouseEvent<HTMLAnchorElement>, item: Notification, href?: string) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    void mark(item, href);
  }

  return <>
    <button type="button" ref={trigger} aria-haspopup="dialog" aria-expanded={open}
      aria-label={unread ? '消息提醒，有未读' : '消息提醒'} aria-controls={open ? panelId : undefined}
      className={styles.bell} onClick={() => {
        if (!open) { setFailed(false); void mutate(); }
        setOpen(!open);
      }}>
      <Bell size={18} strokeWidth={1.65} aria-hidden="true" />
      {unread && <span aria-hidden="true" className={styles.dot} />}
    </button>
    {open && createPortal(
      <div id={panelId} ref={panel} role="dialog" aria-label="消息提醒" tabIndex={-1} className={styles.panel}>
        <div className={styles.head}>
          <strong className={styles.title}>消息提醒</strong>
          <div className={styles.headActions}>
            <button
              type="button"
              className={styles.markAll}
              disabled={!unread || pending}
              onClick={() => void mark()}
            >
              全部标为已读
            </button>
            <button
              type="button"
              className={styles.close}
              aria-label="关闭提醒"
              onClick={() => { setOpen(false); trigger.current?.focus(); }}
            >
              <X size={16} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        </div>
        {(failed || error) && <p role="alert" className={styles.alert}>提醒同步失败，请重试。</p>}
        {!error && !data && <p role="status" className={styles.state}>正在加载提醒…</p>}
        {!error && data?.length === 0 && <p className={styles.state}>暂时没有提醒</p>}
        <div className={styles.list}>
          {data?.map(item => {
            const buildings = item.category === 'quarter_open'
              ? item.quarter_buildings?.filter(building => /^\/update\?/.test(building.target_href)).slice(0, 3) : undefined;
            return <div key={item.id} className={buildings?.length ? styles.quarterItem : undefined}>
              <a className={styles.item} href={item.target_href} data-unread={!item.is_read}
                onClick={event => openNotification(event, item)}>
                <span>{!item.is_read && <span className="sr-only">未读，</span>}{item.title}</span>
                <time dateTime={item.created_at}>{clock.format(new Date(item.created_at))}</time>
                {item.summary && <p>{item.summary}</p>}
              </a>
              {!!buildings?.length && <p className={styles.projects}>
                <span>含</span>
                {buildings.map((building, index) => <span key={building.target_href}>
                  <a href={building.target_href} onClick={event => openNotification(event, item, building.target_href)}>{building.name}</a>
                  {index < buildings.length - 1 && '、'}
                </span>)}
              </p>}
            </div>;
          })}
        </div>
      </div>, document.body)}
  </>;
}
