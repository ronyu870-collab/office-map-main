import { DEFAULT_SYSTEM_CONFIG } from '../../src/lib/system-config/defaults.ts';

// The host must match the public URL used to build the local Next.js client.
// Browser tests intercept this origin and abort every other external request.
export const fixture = new URL(process.env.PERF_FIXTURE_PORT
  ? 'http://127.0.0.1:' + Number(process.env.PERF_FIXTURE_PORT)
  : 'https://example.supabase.co');
export const systemConfig = { config: DEFAULT_SYSTEM_CONFIG, aiPaused: false, budgetExhausted: false };

export function installAdminSession(context, base, session) {
  const authKey = 'sb-' + fixture.hostname.split('.')[0] + '-auth-token';
  return context.addInitScript(({ origin, session, authKey }) => {
    if (location.origin !== origin) return;
    localStorage.setItem('colliers_trusted_device_until', String(Date.now() + 86_400_000));
    localStorage.setItem(authKey, JSON.stringify(session));
  }, { origin: base.origin, session, authKey });
}
