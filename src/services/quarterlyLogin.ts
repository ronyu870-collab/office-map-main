import { supabase } from './supabaseClient';

export const quarterlyLoginPath = '/login?resume=quarterly';

// Only diagnose a failed role lookup. A successful lookup needs no extra request.
export async function diagnoseQuarterlyRole(errorCode?: string) {
  if (errorCode === 'PGRST303' || errorCode === 'PGRST301') return 'expired';
  if (errorCode && errorCode !== 'PGRST116') return 'unavailable';
  try {
    const { data, error } = await supabase.rpc('impersonation_target_v1', {}, { get: true })
      .abortSignal(AbortSignal.timeout(5000));
    if (!error) return data === null ? 'missing' : 'simulation';
    if ((error.code === '42501' && error.message === 'LOGIN_REVOKED')
      || error.code === 'PGRST303' || error.code === 'PGRST301') return 'expired';
    if (error.code === '42501' && error.message.startsWith('IMPERSONATION_')) return 'simulation';
  } catch { /* A failed check must never log out an active employee. */ }
  return 'unavailable';
}
