// 22023 also covers unrelated input errors. Only this exact pair proves
// the transaction failed specifically because the denominator changed.
export const MASTER_AREA_CHANGED = 'quarterly_master_area_changed'

export function isMasterAreaChanged(error: unknown): error is { code: '22023'; message: typeof MASTER_AREA_CHANGED } {
  const value = error as { code?: unknown; message?: unknown } | null
  return value?.code === '22023' && value.message === MASTER_AREA_CHANGED
}
