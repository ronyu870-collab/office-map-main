import ui from './studio.module.css';

export function PitchLoadingScreen({ label = '正在打开 PPT Studio…' }: { label?: string }) {
  return (
    <div className={ui.loadingShell} role="status" aria-live="polite">
      <div className={ui.loadingCard}>
        <span className={ui.loadingSpinner} aria-hidden="true" />
        <span className={ui.loadingLabel}>{label}</span>
      </div>
    </div>
  );
}
