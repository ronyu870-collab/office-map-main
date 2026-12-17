'use client';

import * as React from 'react';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { ArrowRight, Eye, EyeOff, Lock, Mail, Phone } from 'lucide-react';

import { signInWithPassword } from '@/src/services/Auth';
import { useLanguage } from '@/src/i18n/useLanguage';
import { useAppSession } from '@/src/components/SessionProvider';
import { logActionImmediate } from '@/src/utils/audit';
import { perfStart, perfEnd, perfMark } from '@/src/utils/performanceLogger';
import { hasPasswordChangeNotice, setPasswordChangeNotice, subscribeToPasswordChangeNotice } from '@/src/services/passwordChangeNotice';
import { Button, Dialog, IconButton, Input } from '@/src/components/ui';
import { isEditorialVisualPreview } from '@/src/utils/visualPreview';
import { useDocumentTitle } from '@/src/hooks/useDocumentTitle';
import { BRAND_TITLE } from '@/src/lib/pageTitle';
import { shareDestination } from './shareDestination';

export default function LoginPage() {
  const { t } = useLanguage();
  useDocumentTitle(['登录', BRAND_TITLE]);
  const editorialPreview = React.useSyncExternalStore(
    React.useCallback(() => () => {}, []),
    () => isEditorialVisualPreview(window.location.href),
    () => false,
  );
  const router = useRouter();
  const { session } = useAppSession();
  const [email, setEmail] = React.useState('');
  const [phone, setPhone] = React.useState('');
  const [resetEmail, setResetEmail] = React.useState<string | null>(null);
  const [resetMessage, setResetMessage] = React.useState('');
  const [sending, setSending] = React.useState(false);
  async function resetPassword(event: React.FormEvent) {
    event.preventDefault();
    if (sending || !resetEmail?.trim()) return;
    setSending(true);
    setResetMessage('');
    try {
      const { supabase } = await import('@/src/services/supabaseClient');
      const { error } = await supabase.auth.resetPasswordForEmail(resetEmail.trim(), {
        redirectTo: new URL('/settings', window.location.origin).href,
      });
      setResetMessage(error ? '邮件发送失败，请稍后再试。' : '如果该邮箱已注册，请查收重置邮件，点击邮件中的链接设置新密码。');
    } catch {
      setResetMessage('暂时无法发送邮件，请检查网络后重试。');
    } finally { setSending(false); }
  }
  const [password, setPassword] = React.useState('');
  const [showPassword, setShowPassword] = React.useState(false);
  const [trustDevice, setTrustDevice] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<{ field: string; message: string } | null>(null);
  const fail = (field: string, message: string) => {
    setError({ field, message });
    document.getElementById(field)?.focus();
  };
  const passwordChanged = React.useSyncExternalStore(subscribeToPasswordChangeNotice, hasPasswordChangeNotice, () => false);

  const destination = session ? (session.user.app_metadata?.must_change_password ? '/settings?required=1' : '/') : null;
  React.useEffect(() => {
    if (!destination || submitting) return;
    perfMark('登录-开始客户端跳转');
    router.replace(shareDestination(destination, window.location.search, session?.user.id));
  }, [destination, router, submitting, session?.user.id]);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    const emailInput = e.currentTarget.elements.namedItem('email') as HTMLInputElement;
    if (!emailInput.validity.valid) return fail('email', t('请输入有效的企业邮箱'));
    if (!/^\d{11}$/.test(phone.trim())) {
      fail('phone', t('请输入有效的 11 位手机号码'));
      return;
    }

    if (!password) return fail('password', t('请输入密码'));

    perfStart('登录-总耗时');
    setSubmitting(true);

    try {
      perfStart('登录-验证凭据');
      await signInWithPassword({ email: email.trim(), password, phone: phone.trim(), trustDevice });
      setPasswordChangeNotice(false);
      perfEnd('登录-验证凭据');

      perfStart('登录-记录日志');
      void logActionImmediate(email.trim(), 'LOGIN', { status: 'success', platform: 'web', trusted_device: trustDevice });
      perfEnd('登录-记录日志');

      perfEnd('登录-总耗时');
    } catch (err) {
      perfEnd('登录-总耗时');
      fail('email', err instanceof Error ? err.message : t('登录失败，请检查邮箱与密码'));
      void logActionImmediate(email.trim(), 'LOGIN_FAILED', { error: err instanceof Error ? err.message : '未知错误' });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className={editorialPreview
      ? "grid min-h-[100dvh] bg-[var(--cd-color-workspace)] lg:grid-cols-[minmax(0,1fr)_minmax(440px,42%)]"
      : "flex min-h-screen items-center justify-center bg-[var(--cd-color-workspace)] px-4 py-8"}>
      {editorialPreview ? (
        <div aria-hidden="true" className="relative hidden min-h-[100dvh] overflow-hidden bg-[var(--cd-color-brand)] lg:block">
          <Image src="/occupier-insights/office-district.webp" alt="" fill sizes="(min-width: 1024px) 58vw, 1px" className="object-cover object-center" />
          <span className="absolute inset-0 bg-[color:rgb(0_47_97_/_0.1)]" />
        </div>
      ) : null}
      <div className={editorialPreview
        ? "flex min-h-[100dvh] w-full items-center justify-center px-4 py-8 lg:bg-[var(--cd-color-surface)] lg:px-10"
        : "contents"}>
        <div className="w-full max-w-[400px]">
        <div className="mb-5 flex items-center justify-center gap-4 text-left">
          <Image
            src="/colliers-logo.png"
            unoptimized
            alt="Colliers 高力国际"
            width={592}
            height={337}
            priority
            className="h-auto w-[104px] shrink-0"
          />
          <div className="border-l border-[var(--cd-color-border)] pl-4">
            <h1 className="text-[var(--cd-font-size-xl)] font-semibold text-[var(--cd-color-text-primary)]">{t('登录')}</h1>
          </div>
        </div>

        <div className="rounded-2xl bg-[#eaf0f6] p-6 sm:p-7">
          <form noValidate onChange={() => setError(null)} className="space-y-4" onSubmit={handleSubmit} aria-busy={submitting}>
            <div>
              <label htmlFor="email" className="mb-1.5 block text-[var(--cd-font-size-sm)] font-medium text-slate-700">{t('企业邮箱')}</label>
              <div className="relative">
                <Mail size={15} strokeWidth={1.5} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--cd-color-text-muted)]" aria-hidden="true" />
                <Input
                  id="email"
                  invalid={error?.field === 'email'}
                  aria-describedby={error?.field === 'email' ? 'login-error' : undefined}
                  name="email"
                  type="email"
                  autoComplete="email"
                  placeholder="name@colliers.com"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  className="pl-9"
                  required
                />
              </div>
            </div>

            <div>
              <label htmlFor="phone" className="mb-1.5 block text-[var(--cd-font-size-sm)] font-medium text-slate-700">{t('手机号')}</label>
              <div className="relative">
                <Phone size={15} strokeWidth={1.5} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--cd-color-text-muted)]" aria-hidden="true" />
                <Input
                  id="phone"
                  invalid={error?.field === 'phone'}
                  aria-describedby={error?.field === 'phone' ? 'login-error' : undefined}
                  name="phone"
                  type="tel"
                  inputMode="numeric"
                  autoComplete="tel"
                  placeholder={t('请输入 11 位手机号')}
                  value={phone}
                  onChange={e => setPhone(e.target.value)}
                  className="pl-9"
                  required
                />
              </div>
            </div>

            <div>
              <label htmlFor="password" className="mb-1.5 block text-[var(--cd-font-size-sm)] font-medium text-slate-700">{t('密码')}</label>
              <div className="relative flex items-center gap-1">
                <Lock size={15} strokeWidth={1.5} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--cd-color-text-muted)]" aria-hidden="true" />
                <Input
                  id="password"
                  invalid={error?.field === 'password'}
                  aria-describedby={error?.field === 'password' ? 'login-error' : undefined}
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  placeholder={t('请输入密码')}
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  className="min-w-0 flex-1 pl-9"
                  required
                />
                <IconButton
                  onClick={() => setShowPassword(prev => !prev)}
                  label={showPassword ? t('隐藏密码') : t('显示密码')}
                  variant="ghost"
                  size="sm"
                  className="min-h-11 min-w-11 shrink-0"
                >
                  {showPassword ? <EyeOff size={16} strokeWidth={1.5} /> : <Eye size={16} strokeWidth={1.5} />}
                </IconButton>
              </div>
            </div>

            <div className="flex items-center gap-2 pt-0.5">
              <input
                id="trust-device"
                name="trust-device"
                type="checkbox"
                checked={trustDevice}
                onChange={event => setTrustDevice(event.target.checked)}
                className="h-3.5 w-3.5 rounded border-[var(--cd-color-border-strong)] accent-[var(--cd-color-brand)] focus:ring-[var(--cd-color-focus)]"
              />
              <label htmlFor="trust-device" className="cursor-pointer text-[var(--cd-font-size-xs)] text-slate-700">{t('信任此设备 14 天')}</label>
            </div>

            {passwordChanged && (
              <p role="status" className="text-[var(--cd-font-size-sm)] text-slate-700">
                {t('密码已修改，请使用新密码重新登录。')}
              </p>
            )}

            {error && (
              <div id="login-error" role="alert" className="rounded-[var(--cd-radius-md)] border border-[color:rgb(201_54_43_/_0.15)] bg-[var(--cd-color-danger-soft)] px-3 py-2.5 text-[var(--cd-font-size-sm)] text-[var(--cd-color-danger)]">
                {error.message}
              </div>
            )}

            <Button
              type="submit"
              loading={submitting} loadingLabel={t('登录中…')}
              className="mt-1 w-full"
            >
              {t('登录')} <ArrowRight size={16} strokeWidth={1.75} aria-hidden="true" />
            </Button>
          </form>
          <button className="mt-2 min-h-11 text-sm font-medium text-blue-800 hover:underline" type="button"
            onClick={() => { setResetEmail(email); setResetMessage(''); }}>忘记密码？</button>
          {resetEmail !== null && <Dialog soft open title="找回密码" size="sm" onOpenChange={open => { if (!open && !sending) setResetEmail(null); }}>
            <form className="space-y-4 text-sm text-slate-800" onSubmit={resetPassword}>
              <label className="block">公司邮箱
                <Input className="mt-2" autoComplete="email" type="email" required value={resetEmail}
                  onChange={event => { setResetEmail(event.target.value); setResetMessage(''); }} disabled={sending} />
              </label>
              <Button type="submit" disabled={sending}>{sending ? '正在发送…' : '发送重置邮件'}</Button>
              {resetMessage && <p role="status">{resetMessage}</p>}
              <p>没收到邮件？请查看垃圾邮件，或联系团队管理员在后台为你生成临时密码。</p>
            </form>
          </Dialog>}
        </div>

      </div>
      </div>
    </main>
  );
}
