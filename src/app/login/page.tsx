'use client';

import * as React from 'react';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { ArrowRight, Check, Eye, EyeOff, Lock, Mail, Phone } from 'lucide-react';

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
import styles from './login.module.css';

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
  const [resetOpen, setResetOpen] = React.useState(false);
  const [resetEmail, setResetEmail] = React.useState('');
  const [resetPhone, setResetPhone] = React.useState('');
  const [resetFeedback, setResetFeedback] = React.useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [sending, setSending] = React.useState(false);
  async function requestAdminPasswordReset(event: React.FormEvent) {
    event.preventDefault();
    if (sending) return;
    const trimmedEmail = resetEmail.trim();
    const trimmedPhone = resetPhone.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setResetFeedback({ type: 'error', text: t('请输入有效的企业邮箱') });
      return;
    }
    if (!/^\d{11}$/.test(trimmedPhone)) {
      setResetFeedback({ type: 'error', text: t('请输入有效的 11 位手机号码') });
      return;
    }
    setSending(true);
    setResetFeedback(null);
    try {
      const response = await fetch('/api/auth/request-password-reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: trimmedEmail, phone: trimmedPhone }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        setResetFeedback({
          type: 'error',
          text: typeof result.error === 'string' && result.error ? result.error : '提交失败，请稍后重试或直接联系管理员。',
        });
        return;
      }
      setResetFeedback({
        type: 'success',
        text: typeof result.message === 'string' && result.message
          ? result.message
          : '重置申请已发送给系统管理员。管理员重置后会将临时密码发给你，使用临时密码登录后修改即可。',
      });
    } catch {
      setResetFeedback({ type: 'error', text: '网络暂时不可用，请直接联系下方管理员协助重置密码。' });
    } finally {
      setSending(false);
    }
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

  // A revoked login may still be cached. Only the completed phone-verified
  // sign-in may resume the workspace, never a cached session or a URL target.
  const [verifiedLogin, setVerifiedLogin] = React.useState<string | null>(null);
  const destination = session ? (session.user.app_metadata?.must_change_password ? '/settings?required=1' : '/') : null;
  React.useEffect(() => {
    if (!destination || submitting) return;
    const resumeQuarterly = new URLSearchParams(window.location.search).get('resume') === 'quarterly';
    if (resumeQuarterly && (!verifiedLogin || session?.sessionId !== verifiedLogin)) return;
    perfMark('登录-开始客户端跳转');
    if (resumeQuarterly && destination === '/') {
      router.replace('/update');
      return;
    }
    router.replace(shareDestination(destination, window.location.search, session?.user.id));
  }, [destination, router, submitting, session?.user.id, session?.sessionId, verifiedLogin]);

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
      const verified = await signInWithPassword({ email: email.trim(), password, phone: phone.trim(), trustDevice });
      setVerifiedLogin(verified.sessionId);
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

  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const phoneValid = /^\d{11}$/.test(phone.trim());

  return (
    <main className={editorialPreview
      ? "grid min-h-[100dvh] bg-[var(--cd-color-workspace)] lg:grid-cols-[minmax(0,1fr)_minmax(440px,42%)]"
      : styles.page}>
      {editorialPreview ? (
        <div aria-hidden="true" className="relative hidden min-h-[100dvh] overflow-hidden bg-[var(--cd-color-brand)] lg:block">
          <Image src="/occupier-insights/office-district.webp" alt="" fill sizes="(min-width: 1024px) 58vw, 1px" className="object-cover object-center" />
          <span className="absolute inset-0 bg-[color:rgb(0_47_97_/_0.1)]" />
        </div>
      ) : null}
      <div className={editorialPreview
        ? "flex min-h-[100dvh] w-full items-center justify-center px-4 py-8 lg:bg-[var(--cd-color-surface)] lg:px-10"
        : "contents"}>
        <div className={styles.shell}>
          <div className={styles.header}>
            <Image
              src="/colliers-logo.png"
              unoptimized
              alt="Colliers 高力国际"
              width={592}
              height={337}
              priority
              className={styles.logo}
            />
            <span className={styles.divider} aria-hidden="true" />
            <h1 className={styles.title}>{t('登录')}</h1>
          </div>

          <div className={styles.card}>
            <form noValidate onChange={() => setError(null)} onSubmit={handleSubmit} aria-busy={submitting}>
              <div className={styles.fields}>
                <div className={styles.field}>
                  <label htmlFor="email" className={styles.label}>{t('企业邮箱')}</label>
                  <div className={styles.inputWrap}>
                    <Mail size={15} strokeWidth={1.65} className={styles.inputIcon} aria-hidden="true" />
                    <span className={styles.iconRail} aria-hidden="true" />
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
                      className={styles.fieldInput}
                      required
                    />
                    <span
                      className={`${styles.validBadge} ${emailValid ? styles.validBadgeVisible : ''}`}
                      aria-hidden="true"
                    >
                      <Check size={11} strokeWidth={2.8} />
                    </span>
                  </div>
                </div>

                <div className={styles.field}>
                  <label htmlFor="phone" className={styles.label}>{t('手机号')}</label>
                  <div className={styles.inputWrap}>
                    <Phone size={15} strokeWidth={1.65} className={styles.inputIcon} aria-hidden="true" />
                    <span className={styles.iconRail} aria-hidden="true" />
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
                      className={styles.fieldInput}
                      required
                    />
                    <span
                      className={`${styles.validBadge} ${phoneValid ? styles.validBadgeVisible : ''}`}
                      aria-hidden="true"
                    >
                      <Check size={11} strokeWidth={2.8} />
                    </span>
                  </div>
                </div>

                <div className={styles.field}>
                  <label htmlFor="password" className={styles.label}>{t('密码')}</label>
                  <div className={styles.inputWrap}>
                    <Lock size={15} strokeWidth={1.65} className={styles.inputIcon} aria-hidden="true" />
                    <span className={styles.iconRail} aria-hidden="true" />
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
                      className={`${styles.fieldInput} ${styles.passwordInput}`}
                      required
                    />
                    <IconButton
                      onClick={() => setShowPassword(prev => !prev)}
                      label={showPassword ? t('隐藏密码') : t('显示密码')}
                      variant="ghost"
                      size="sm"
                      className={styles.eyeButton}
                    >
                      {showPassword ? <EyeOff size={16} strokeWidth={1.65} /> : <Eye size={16} strokeWidth={1.65} />}
                    </IconButton>
                  </div>
                </div>
              </div>

              <div className={styles.footer}>
                <div className={styles.utilityRow}>
                  <label htmlFor="trust-device" className={styles.checkLabel}>
                    <input
                      id="trust-device"
                      name="trust-device"
                      type="checkbox"
                      checked={trustDevice}
                      onChange={event => setTrustDevice(event.target.checked)}
                      className={styles.checkbox}
                    />
                    <span>{t('信任此设备 14 天')}</span>
                  </label>
                  <button
                    className={styles.forgotLink}
                    type="button"
                    onClick={() => {
                      setResetEmail(email);
                      setResetPhone(phone);
                      setResetFeedback(null);
                      setResetOpen(true);
                    }}
                  >
                    忘记密码？
                  </button>
                </div>

                {passwordChanged && (
                  <p role="status" className={styles.notice}>
                    {t('密码已修改，请使用新密码重新登录。')}
                  </p>
                )}

                {error && (
                  <div id="login-error" role="alert" className={styles.errorAlert}>
                    {error.message}
                  </div>
                )}

                <Button
                  type="submit"
                  loading={submitting} loadingLabel={t('登录中…')}
                  className={styles.submitButton}
                >
                  {t('登录')} <ArrowRight size={15} strokeWidth={1.9} aria-hidden="true" />
                </Button>
              </div>
            </form>

            {resetOpen && (
              <Dialog
                open
                title="申请重置密码"
                size="sm"
                onOpenChange={open => { if (!open && !sending) setResetOpen(false); }}
              >
                <form noValidate className="space-y-4 text-sm text-slate-700" onSubmit={requestAdminPasswordReset}>
                  <p className="leading-relaxed text-slate-600">
                    填写企业邮箱和手机号，系统会立即提醒管理员为你生成临时密码；管理员重置后会将临时密码发给你。
                  </p>
                  <label className="block font-medium text-slate-700">
                    企业邮箱
                    <Input
                      className="mt-1.5"
                      autoComplete="email"
                      type="email"
                      placeholder="name@colliers.com"
                      required
                      value={resetEmail}
                      onChange={event => { setResetEmail(event.target.value); setResetFeedback(null); }}
                      disabled={sending}
                    />
                  </label>
                  <label className="block font-medium text-slate-700">
                    手机号
                    <Input
                      className="mt-1.5"
                      autoComplete="tel"
                      type="tel"
                      inputMode="numeric"
                      placeholder="请输入 11 位手机号"
                      required
                      value={resetPhone}
                      onChange={event => { setResetPhone(event.target.value); setResetFeedback(null); }}
                      disabled={sending}
                    />
                  </label>
                  {resetFeedback && (
                    <p
                      role={resetFeedback.type === 'error' ? 'alert' : 'status'}
                      className={resetFeedback.type === 'error' ? styles.errorAlert : styles.notice}
                    >
                      {resetFeedback.text}
                    </p>
                  )}
                  <Button type="submit" loading={sending} loadingLabel="正在通知管理员…" className="w-full">
                    通知管理员重置密码
                  </Button>
                  <div className={styles.fallbackContact}>
                    若急需使用或提交失败，可直接联系 <strong>Vivi</strong>、<strong>Becky</strong> 或 <strong>Ron</strong>
                    <span className="whitespace-nowrap">（微信：18801376617）</span>。
                  </div>
                </form>
              </Dialog>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}
