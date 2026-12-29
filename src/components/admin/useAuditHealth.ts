import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/src/services/supabaseClient';

export interface AuditHealth {
  sampled_at?: string;
  storage_history?: { day: string; bytes: number; estimated_rows: number }[];
  pending_sample?: { id: string; action_type: string; target_id?: string; created_at: string }[];
  auth?: { failed_logins: number; inspected: number } | null;
  drafts?: {
    open_conflicts: number; pending_files: number; denied_24h: number; failures_24h: number; admin_restores_24h: number;
    stale_sync?: number; failed_files?: number; pending_submissions?: number;
    save_attempts?: number; save_successes?: number; save_mean_ms?: number | null;
    restore_attempts?: number; restore_successes?: number;
  };
  outbox?: {
    pending: number; retrying: number; oldest: string | null;
    dead_letter_count?: number; oldest_pending_age_seconds?: number | null;
  };
  outbox_storage_bytes?: number;
  repeated_operations?: number;
  permission_changes?: number;
  summary: {
    inspected: number; failures: number; unknown_actors: number; denied: number; deletes: number; exports: number;
    recent_deletes?: number; recent_exports?: number; last_write: string | null; lag_p95_ms: number | null;
  };
  pending_operations: number;
  storage_bytes: number;
  estimated_rows: number;
  retention: { ordinary_days: number; automatic_cleanup: boolean };
}

export function useAuditHealth(enabled: boolean) {
  const [health, setHealth] = useState<AuditHealth | null>(null);
  const [healthError, setHealthError] = useState('');
  const [refreshVersion, setRefreshVersion] = useState(0);
  const refreshHealth = useCallback(() => setRefreshVersion(value => value + 1), []);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    async function load() {
      try {
        const { data, error } = await supabase.rpc('admin_audit_health').abortSignal(controller.signal);
        if (controller.signal.aborted) return;
        if (error || !data?.summary || !data.retention) throw new Error('Audit health unavailable');
        setHealth(data as AuditHealth);
        setHealthError('');
      } catch {
        if (controller.signal.aborted) return;
        setHealth(null);
        setHealthError('暂时无法读取近 24 小时的审计状态。');
      }
    }
    void load();
    return () => controller.abort();
  }, [enabled, refreshVersion]);
  return { health: enabled ? health : null, healthError: enabled ? healthError : '', refreshHealth };
}
