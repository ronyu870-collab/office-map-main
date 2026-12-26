'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle } from 'lucide-react';

import { useImpersonation } from '@/src/contexts/ImpersonationContext';
import { useAppSession } from '@/src/components/SessionProvider';
import { useLanguage } from '@/src/i18n/useLanguage';
import { completePasswordChange, discardPasswordChangeSession, PasswordChangedSessionError } from '@/src/services/passwordChange';
import { AppHeader, Button, Input, LoadingState, Panel } from '@/src/components/ui';
import { useDocumentTitle } from '@/src/hooks/useDocumentTitle';

import { shareDestination } from '../login/shareDestination';

export default function SettingsPage() {
  const { t } = useLanguage();
  useDocumentTitle('修改密码');
  const router = useRouter();
  const { session: appSession, status, refreshSession } = useAppSession();
  const { isReadOnly } = useImpersonation();
  const userEmail = appSession?.user.email ?? '';
  const displayName = appSession?.displayName ?? '';
  const [newPassword, setNewPassword] = React.useState('');
  const [confirmPassword, setConfirmPassword] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);
  const passwordChangeRequired = Boolean(appSession?.user.app_metadata?.must_change_password);
  const [message, setMessage] = React.useState<{ field: string; text: string } | null>(null);
  const fail = (field: string, text: string) => {
    setMessage({ field, text });
    document.getElementById(field)?.focus();
  };
  const isLoadingUser = status !== 'authenticated' || !userEmail;

  React.useEffect(() => {
    if (status === 'unauthenticated') router.replace(shareDestination('/login', window.location.search));
  }, [router, status]);

  async function handleUpdatePassword(e: React.FormEvent) {
    e.preventDefault();
    if (isReadOnly) return;
    setMessage(null);
    if (newPassword.length < 10) { fail('new-password', t('密码长度不能少于 10 位')); return; }
    if (!/[A-Za-z]/.test(newPassword) || !/\d/.test(newPassword)) {
      fail('new-password', t('密码必须同时包含字母和数字'));
      return;
    }
    if (newPassword !== confirmPassword) { fail('confirm-password', t('两次输入的密码不一致')); return; }
    setSubmitting(true);
    try {
      const nextSession = await completePasswordChange(newPassword);
      const resolved = await refreshSession();
      if (!resolved || resolved.user.id !== nextSession.user.id || resolved.user.app_metadata?.must_change_password !== false) {
        await discardPasswordChangeSession().catch(() => undefined);
        throw new PasswordChangedSessionError();
      }
      setNewPassword('');
      setConfirmPassword('');
      router.replace(shareDestination('/', window.location.search, resolved.user.id));
    } catch (err: unknown) {
      if (err instanceof PasswordChangedSessionError) {
        setNewPassword('');
        setConfirmPassword('');
        router.replace(shareDestination('/login', window.location.search));
        return;
      }
      const errorMessage = err instanceof Error ? err.message : t('密码修改失败，请稍后重试');
      fail('new-password', errorMessage);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex h-[calc(100dvh-var(--simulation-height,0px))] flex-col overflow-hidden bg-[var(--cd-color-canvas)] text-[var(--cd-color-text-primary)]">
      <header className="shrink-0 border-b border-[var(--cd-color-border)] bg-[var(--cd-color-surface)]">
        <div className="mx-auto w-full max-w-md">
          <AppHeader title={t('修改密码')} homeLabel={t('主页')} homeHref={passwordChangeRequired ? undefined : '/'} />
        </div>
      </header>
      <main className="mx-auto w-full max-w-md flex-1 overflow-y-auto px-4 py-8 sm:px-6">
        {isLoadingUser ? (
          <Panel><LoadingState label={t('正在加载修改密码页面')} /></Panel>
        ) : (
          <Panel className="p-6">
            <p className="mb-4 text-sm text-[var(--cd-color-text-secondary)]">{displayName || userEmail}</p>
            {isReadOnly && <p role="status" className="mb-4 text-sm text-[var(--cd-color-text-primary)]">只读模拟期间无法修改密码。请先退出模拟。</p>}
            {passwordChangeRequired && !isReadOnly && (
              <div className="mb-4 rounded-lg border border-amber-100 bg-amber-50 px-3 py-2.5 text-[12px] text-amber-700">
                {t('首次登录需先修改临时密码。')}
              </div>
            )}
            <form noValidate onChange={() => setMessage(null)} onSubmit={handleUpdatePassword}>
              <fieldset disabled={isReadOnly} className="space-y-4 disabled:opacity-60">
              <div>
                <label htmlFor="new-password" className="mb-1.5 block text-xs font-medium text-[var(--cd-color-text-secondary)]">{t('新密码')}</label>
                <Input id="new-password" invalid={message?.field === 'new-password'}
                  aria-describedby={message?.field === 'new-password' ? 'password-error' : undefined}
                  type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)}
                  placeholder={t('至少 10 位，包含字母和数字')}
                  required
                />
              </div>
              <div>
                <label htmlFor="confirm-password" className="mb-1.5 block text-xs font-medium text-[var(--cd-color-text-secondary)]">{t('确认新密码')}</label>
                <Input id="confirm-password" invalid={message?.field === 'confirm-password'}
                  aria-describedby={message?.field === 'confirm-password' ? 'password-error' : undefined}
                  type="password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder={t('请再次输入新密码')}
                  required
                />
              </div>
              {message && (
                <div id="password-error" role="alert" className="flex items-start gap-2.5 rounded-lg border border-red-100 bg-red-50 px-3 py-2.5 text-sm text-red-700">
                  <AlertCircle size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
                  <span>{message.text}</span>
                </div>
              )}
              <Button
                type="submit" loading={submitting} loadingLabel={t('保存中…')}
                className="w-full"
              >
                {t('确认修改')}
              </Button>
              </fieldset>
            </form>
          </Panel>
        )}
      </main>
    </div>
  );
}
