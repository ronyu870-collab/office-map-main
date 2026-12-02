import { officeGrade } from '@/src/app/map/model/marketIdentity';

/** Reader-facing labels. The catalogue's original grade remains the filtering key. */
export function formatResearchGrade(grade: string | null | undefined): string | null {
  const value = grade?.trim();
  if (!value) return null;
  if (['P', 'PREMIUM GRADE A', '超甲级'].includes(value.toUpperCase())) return '超甲级';
  const bucket = officeGrade(value);
  return { a: '甲级', b: '乙级', park: '产业园', other: value }[bucket];
}
