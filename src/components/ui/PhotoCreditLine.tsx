'use client';

import type { CompactPhotoCredit } from '@/src/lib/building-photos/attribution';

export function PhotoCreditLine({
  credit,
  className,
}: {
  credit: CompactPhotoCredit;
  className?: string;
}) {
  const hasAuthor = Boolean(credit.author);
  const hasLicense = Boolean(credit.licenseLabel && credit.licenseUrl);
  if (!hasAuthor && !hasLicense) return null;

  const linkClass =
    'text-inherit no-underline border-b border-current/25 hover:text-[var(--cd-color-brand,#0065b3)] hover:border-current transition-colors';

  return (
    <span
      className={
        className ??
        'inline-flex max-w-full items-baseline gap-1 text-xs font-normal leading-snug text-[var(--cd-color-text-secondary,#667085)]'
      }
    >
      {hasAuthor &&
        (credit.authorUrl ? (
          <a
            href={credit.authorUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={linkClass}
            title={credit.author}
            onClick={event => event.stopPropagation()}
          >
            {credit.author}
          </a>
        ) : (
          <span className="truncate" title={credit.author}>
            {credit.author}
          </span>
        ))}
      {hasAuthor && hasLicense && (
        <span aria-hidden="true" className="opacity-60">
          ·
        </span>
      )}
      {hasLicense && credit.licenseUrl && (
        <a
          href={credit.licenseUrl}
          target="_blank"
          rel="noopener noreferrer"
          className={linkClass}
          onClick={event => event.stopPropagation()}
        >
          {credit.licenseLabel}
        </a>
      )}
    </span>
  );
}
