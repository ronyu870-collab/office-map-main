import { ChartNoAxesColumnIncreasing, Plus, X } from 'lucide-react';
import type { ReactNode } from 'react';
import styles from './pitch-v2.module.css';

export function ItemAction({ label, onClick, add = false }: { label: string; onClick: () => void; add?: boolean }) {
  const Icon = add ? Plus : X;
  return <button type="button" className={`${styles.itemAction} ${add ? styles.itemAdd : styles.itemRemove}`}
    aria-label={label} title={label} onClick={onClick}>
    <Icon size={15} aria-hidden="true" />
  </button>;
}

export function CanvasDataEditor({ label, children, onClose }: { label: string; children: ReactNode; onClose?: () => void }) {
  return <details className={styles.dataEditor} data-pitch-layer onToggle={event => {
    if (!event.currentTarget.open) onClose?.();
  }}>
    <summary><ChartNoAxesColumnIncreasing size={15} aria-hidden="true" />{label}</summary>
    <div className={styles.dataEditorPanel}>{children}</div>
  </details>;
}
