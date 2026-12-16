'use client';

import * as React from 'react';
import Link from 'next/link';
import { directEdit } from '@/src/app/update/quarterlyEditLinks';
import { configuredSubmissionPeriod } from '@/src/app/update/quarterlyPeriodStatus';
import { Button, Dialog } from '@/src/components/ui';
import { resolveBuildingId } from '@/src/services/buildingIdentity';
import { supabase } from '@/src/services/supabaseClient';

interface BuildingMetricsEditModalProps {
  buildingId: string;
  buildingName: string;
  isOpen: boolean;
  onClose: () => void;
}

type Destination =
  | { status: 'loading' | 'unavailable' | 'error' }
  | { status: 'ready'; href: string; period: { year: number; quarter: number } };

export function BuildingMetricsEditModal({
  buildingId, buildingName, isOpen, onClose,
}: BuildingMetricsEditModalProps) {
  const [retry, setRetry] = React.useState(0);
  const [result, setResult] = React.useState<{ buildingId: string; destination: Destination }>();
  const destination: Destination = result?.buildingId === buildingId ? result.destination : { status: 'loading' };

  React.useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    const request = new AbortController();
    function show(destination: Destination) {
      if (!cancelled) setResult({ buildingId, destination });
    }
    show({ status: 'loading' });
    void (async () => {
      const [canonicalId, settings] = await Promise.all([
        resolveBuildingId(supabase, buildingId),
        supabase.from('app_settings').select('key,value')
          .in('key', ['current_submission_year', 'current_submission_quarter']).abortSignal(request.signal),
      ]);
      if (cancelled) return;
      const period = configuredSubmissionPeriod(settings.data ?? []);
      if (settings.error || !period) throw new Error('CURRENT_SUBMISSION_PERIOD_UNAVAILABLE');
      const { data, error } = await supabase.from('buildings').select('id').eq('id', canonicalId)
        .eq('is_active', true).eq('tracking_scope', 'tracked').eq('project_type', 'stock').abortSignal(request.signal).maybeSingle();
      if (error) throw error;
      show(data ? { status: 'ready', period, href: directEdit(data.id, period) } : { status: 'unavailable' });
    })().catch(() => show({ status: 'error' }));
    return () => { cancelled = true; request.abort(); };
  }, [buildingId, isOpen, retry]);

  return (
    <Dialog open={isOpen} onOpenChange={open => { if (!open) onClose(); }} layer="map"
      title="编辑季度指标" closeLabel="关闭指标编辑" description={buildingName} size="sm"
      footer={destination.status === 'ready' ? (
        <Link href={destination.href} prefetch={false}
          className="inline-flex min-h-11 items-center rounded-md bg-[var(--cd-color-brand)] px-4 py-2 font-medium text-white hover:opacity-90">
          前往季度代改
        </Link>
      ) : undefined}
    >
      {destination.status === 'loading' && <p role="status">正在读取当前填报季度…</p>}
      {destination.status === 'ready' && <p>当前开放 {destination.period.year} Q{destination.period.quarter}，请在季度填报页修改并提交指标。</p>}
      {destination.status === 'unavailable' && <p role="status">该项目未纳入当前季度的在跟楼宇范围。</p>}
      {destination.status === 'error' && (
        <div role="alert" className="space-y-3">
          <p>暂时无法确认楼宇或当前填报季度。</p>
          <Button variant="secondary" onClick={() => setRetry(count => count + 1)}>重新读取</Button>
        </div>
      )}
    </Dialog>
  );
}

export default BuildingMetricsEditModal;
