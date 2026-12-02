'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import type { ReportSceneMeta } from '@/src/lib/research-studio/contract';
import styles from './ReportChrome.module.css';

type ReportTopBarProps = {
  title: string;
  homeHref?: string;
  homeLabel?: string;
  statusBadge?: ReactNode;
  scenes: readonly ReportSceneMeta[];
  activeScene: string;
  onJumpScene: (id: string) => void;
  actions?: ReactNode;
  drawerOpen: boolean;
  onOpenDrawer: () => void;
};

export function ReportTopBar({
  title,
  homeHref,
  homeLabel = '← 返回平台',
  statusBadge,
  scenes,
  activeScene,
  onJumpScene,
  actions,
  drawerOpen,
  onOpenDrawer,
}: ReportTopBarProps) {
  return (
    <header className={styles.topBar}>
      <div className={styles.topBarInner}>
        <div className={styles.brandGroup}>
          {homeHref && (
            <>
              <Link href={homeHref} className={styles.homeLink}>
                {homeLabel}
              </Link>
              <span className={styles.topDivider} aria-hidden="true" />
            </>
          )}
          <span className={styles.topTitle}>{title}</span>
          {statusBadge}
        </div>

        <nav className={styles.sceneNav} aria-label="章节快捷导航">
          {scenes.map(scene => (
            <button
              key={scene.id}
              type="button"
              className={`${styles.sceneAnchor} ${activeScene === scene.id ? styles.sceneAnchorActive : ''}`}
              onClick={() => onJumpScene(scene.id)}
            >
              {scene.shortLabel}
            </button>
          ))}
        </nav>

        <div className={styles.topActions}>
          {actions}
          <button
            type="button"
            className={styles.drawerToggle}
            aria-expanded={drawerOpen}
            aria-label="打开报告目录"
            onClick={onOpenDrawer}
          >
            目录
          </button>
        </div>
      </div>
    </header>
  );
}

type ReportTocDrawerProps = {
  open: boolean;
  title: string;
  scenes: readonly ReportSceneMeta[];
  extraItems?: ReadonlyArray<{ id: string; label: string }>;
  footerLinks?: ReactNode;
  onJumpScene: (id: string) => void;
  onClose: () => void;
};

export function ReportTocDrawer({
  open,
  title,
  scenes,
  extraItems = [],
  footerLinks,
  onJumpScene,
  onClose,
}: ReportTocDrawerProps) {
  if (!open) return null;

  return (
    <div
      className={styles.drawerBackdrop}
      role="dialog"
      aria-modal="true"
      aria-label="报告目录"
      onClick={event => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className={styles.drawerPanel}>
        <div className={styles.drawerHeader}>
          <h2 className={styles.drawerTitle}>{title}</h2>
          <button
            type="button"
            className={styles.drawerClose}
            aria-label="关闭目录"
            onClick={onClose}
          >
            ✕
          </button>
        </div>

        <div className={styles.drawerList}>
          {scenes.map(scene => (
            <button
              key={scene.id}
              type="button"
              className={styles.drawerItem}
              onClick={() => onJumpScene(scene.id)}
            >
              {scene.fullLabel}
            </button>
          ))}
          {extraItems.map(item => (
            <button
              key={item.id}
              type="button"
              className={styles.drawerItem}
              onClick={() => onJumpScene(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>

        {footerLinks && <div className={styles.drawerMeta}>{footerLinks}</div>}
      </div>
    </div>
  );
}

type ReportProvenanceAppendixProps = {
  id?: string;
  title: string;
  subtitle: string;
  open: boolean;
  openLabel: string;
  closeLabel: string;
  onToggle: () => void;
  children: ReactNode;
};

export function ReportProvenanceAppendix({
  id = 'scene-appendix',
  title,
  subtitle,
  open,
  openLabel,
  closeLabel,
  onToggle,
  children,
}: ReportProvenanceAppendixProps) {
  return (
    <div id={id}>
      <div className={styles.appendixBar}>
        <div>
          <strong>{title}</strong>
          <span className={styles.appendixSubtitle}>{subtitle}</span>
        </div>
        <button
          type="button"
          className={`${styles.appendixToggle} ${open ? styles.appendixToggleActive : ''}`}
          aria-expanded={open}
          onClick={onToggle}
        >
          {open ? closeLabel : openLabel}
        </button>
      </div>
      {open && <div className={styles.appendixBody}>{children}</div>}
    </div>
  );
}
