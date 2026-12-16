'use client';

import { createContext, useContext, useEffect, type ReactNode } from 'react';
import useSWR from 'swr';
import { z } from 'zod';
import { useAppSession } from '@/src/components/SessionProvider';
import { useImpersonation } from '@/src/contexts/ImpersonationContext';
import { DEFAULT_SYSTEM_CONFIG } from './defaults';
import { systemConfigSchema } from './schema';
import type { PermissionContext } from '../permissions';

const response = z.strictObject({ config: systemConfigSchema, aiPaused: z.boolean(), budgetExhausted: z.boolean() });
export type ClientPermissionContext = PermissionContext & {
  config: z.infer<typeof systemConfigSchema>;
  configLoading?: boolean;
  configError?: boolean;
  reloadConfig?: () => void;
};
const Context = createContext<ClientPermissionContext | null>(null);
export function SystemConfigProvider({ children }: { children: ReactNode }) {
  const { session, status } = useAppSession();
  const { isImpersonating, targetUserId } = useImpersonation();
  const token = status === 'authenticated' && session?.session?.access_token;
  const { data, error, isLoading, mutate } = useSWR(token ? ['/api/system-config', session?.user.id, session?.sessionId, session?.role] : null, async () => {
    const result = await fetch('/api/system-config', { headers: { Authorization: 'Bearer ' + token }, cache: 'no-store' });
    if (!result.ok) throw new Error('CONFIG_UNAVAILABLE');
    return response.parse(await result.json());
  }, { revalidateOnFocus: true, refreshInterval: 60_000 });
  useEffect(() => {
    if (!token || typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel('site-config-changed');
    channel.onmessage = () => { void mutate(); };
    return () => channel.close();
  }, [token, mutate]);
  const value: ClientPermissionContext = {
    role: session?.role,
    isImpersonating: isImpersonating || !!targetUserId,
    active: !!data && !!token && !session?.user.app_metadata?.must_change_password,
    configLoading: Boolean(token && isLoading && !data && !error),
    configError: Boolean(token && error && !data),
    reloadConfig: () => { void mutate(); },
    ...(data ?? { config: DEFAULT_SYSTEM_CONFIG, aiPaused: true, budgetExhausted: true }),
  };
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
export function usePermissionContext(role?: string | null): ClientPermissionContext {
  const context = useContext(Context);
  return context ?? { role, active: true, isImpersonating: false, aiPaused: false, budgetExhausted: false, config: DEFAULT_SYSTEM_CONFIG };
}
export function useSystemConfig() {
  return useContext(Context)?.config ?? DEFAULT_SYSTEM_CONFIG;
}
