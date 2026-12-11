import type { SelectHTMLAttributes } from 'react';

export const fieldClass = 'min-h-11 w-full rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] px-3 py-2 text-sm text-[var(--cd-color-text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--cd-color-focus)]';

export function PlanSelect<T extends string>({ items, all, ...props }: Omit<SelectHTMLAttributes<HTMLSelectElement>, 'children'> & {
  items: Readonly<Record<T, string>>;
  all?: string;
}) {
  return <select className={fieldClass} {...props}>
    {all && <option value="">{all}</option>}
    {Object.entries<string>(items).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
  </select>;
}
