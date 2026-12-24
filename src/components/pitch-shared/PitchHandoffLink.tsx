"use client";

import { evaluatePermission } from '@/src/lib/permissions';
import { usePermissionContext } from '@/src/lib/system-config/client';
import { createContext, useContext, type ReactNode } from "react";
import { FilePlus2 } from "lucide-react";
import Link from "next/link";
import { z } from "zod";
import { quarterKey, quarterSchema } from "@/src/lib/business-core/queries/contracts";


import { pitchHandoffNavigationSchema, pitchHandoffPrefix, type PitchHandoffNavigation } from '@/src/lib/pitch-shared/handoff-navigation';
export { MAX_PITCH_BUILDINGS, pitchLeaseSearchSourceSchema, pitchStackingSourceSchema, readPitchHandoff } from '@/src/lib/pitch-shared/handoff-navigation';
export type { PitchHandoffNavigation, PitchLeaseSearchSource } from '@/src/lib/pitch-shared/handoff-navigation';

const PitchHandoffVisibility = createContext({ enabled: false, analysisReplay: false });
export function PitchHandoffProvider({ enabled = true, analysisReplay = false, children }: {
  enabled?: boolean; analysisReplay?: boolean; children: ReactNode;
}) {
  const context = usePermissionContext();
  const allowed = enabled && evaluatePermission(context, 'ppt_studio');
  return <PitchHandoffVisibility.Provider value={{ enabled: allowed, analysisReplay: allowed && analysisReplay }}>{children}</PitchHandoffVisibility.Provider>;
}
export function usePitchHandoffEnabled() {
  return useContext(PitchHandoffVisibility).enabled;
}
export function usePitchAnalysisReplay() {
  return useContext(PitchHandoffVisibility).analysisReplay;
}

const analysisPeriodsSchema = z.object({
  base: quarterSchema.optional(), current: quarterSchema.optional(),
  start: quarterSchema.optional(), end: quarterSchema.optional(), period: quarterSchema.nullish(),
});
export function readPitchAnalysisPeriods(parameters: unknown) {
  const parsed = analysisPeriodsSchema.safeParse(parameters);
  if (!parsed.success) return {};
  const { base, current, start, end, period } = parsed.data;
  const first = base ?? start;
  const last = current ?? end ?? period;
  return { start: first && quarterKey(first), end: last ? quarterKey(last) : undefined };
}

export function PitchHandoffLink({ source, period, language, caseProject, caseSubset, className, label = "加入 Pitch", iconOnly = false, text, trailingIcon, 'aria-describedby': describedBy }: PitchHandoffNavigation & {
  className?: string;
  label?: string;
  iconOnly?: boolean;
  text?: string;
  trailingIcon?: ReactNode;
  'aria-describedby'?: string;
}) {
  const enabled = usePitchHandoffEnabled();
  if (!enabled) return null;
  const handoff = pitchHandoffNavigationSchema.safeParse({ source, period, language, caseProject, caseSubset });
  if (!handoff.success) return null;
  return <Link href={`/intelligence/pitch${caseProject ? '?project=' + caseProject : ''}${pitchHandoffPrefix}${encodeURIComponent(JSON.stringify(handoff.data))}`}
    target="_blank" rel="noopener noreferrer" prefetch={false} className={className}
    aria-label={label} aria-describedby={describedBy} title={iconOnly ? label : undefined}>
    <FilePlus2 size={16} aria-hidden="true" />
    {!iconOnly && <span>{text ?? (source.kind === "quarterly-research" && source.view ? "引用到 Pitch" : "加入 Pitch")}</span>}
    {trailingIcon}
  </Link>;
}
