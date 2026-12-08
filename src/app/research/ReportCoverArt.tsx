'use client';

export type CoverVisualVariant =
  | 'submarket_comparison'
  | 'supply_outlook'
  | 'site_selection'
  | 'park_comparison'
  | 'asset_comparison'
  | 'my_research'
  | 'special';

/**
 * 面向无实景照片研报的建筑几何数据封面。
 * 采用克制的矿物质浅底与精密向量几何线条，确保任意未来新增研报都能保持统一出版美感。
 */
export function ReportCoverArt({
  variant,
  className,
}: {
  variant: CoverVisualVariant;
  className?: string;
}) {
  if (variant === 'submarket_comparison') {
    return (
      <svg
        viewBox="0 0 320 200"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={className}
        aria-hidden="true"
      >
        <rect width="320" height="200" fill="#EAEFF4" />
        <line x1="28" y1="156" x2="292" y2="156" stroke="#0B4B85" strokeOpacity="0.18" strokeWidth="1" />
        <line x1="28" y1="116" x2="292" y2="116" stroke="#0B4B85" strokeOpacity="0.09" strokeWidth="1" />
        <line x1="28" y1="76" x2="292" y2="76" stroke="#0B4B85" strokeOpacity="0.09" strokeWidth="1" />
        {/* Left district skyline bars */}
        <rect x="44" y="64" width="26" height="92" rx="2" fill="#0B4B85" fillOpacity="0.88" />
        <rect x="76" y="42" width="26" height="114" rx="2" fill="#0B4B85" />
        <rect x="108" y="84" width="26" height="72" rx="2" fill="#0B4B85" fillOpacity="0.62" />
        {/* Divider meridian */}
        <line x1="160" y1="30" x2="160" y2="170" stroke="#0B4B85" strokeOpacity="0.24" strokeDasharray="3 4" />
        {/* Right district comparison bars */}
        <rect x="186" y="96" width="26" height="60" rx="2" fill="#4B79A6" fillOpacity="0.72" />
        <rect x="218" y="78" width="26" height="78" rx="2" fill="#4B79A6" fillOpacity="0.92" />
        <rect x="250" y="108" width="26" height="48" rx="2" fill="#4B79A6" fillOpacity="0.5" />
        {/* Trend connector */}
        <path d="M89 42L231 78" stroke="#B05337" strokeWidth="1.5" strokeOpacity="0.75" />
        <circle cx="89" cy="42" r="3.5" fill="#FAF8F3" stroke="#B05337" strokeWidth="1.5" />
        <circle cx="231" cy="78" r="3.5" fill="#FAF8F3" stroke="#B05337" strokeWidth="1.5" />
      </svg>
    );
  }

  if (variant === 'supply_outlook') {
    return (
      <svg
        viewBox="0 0 320 200"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={className}
        aria-hidden="true"
      >
        <rect width="320" height="200" fill="#EBF0EC" />
        <line x1="28" y1="158" x2="292" y2="158" stroke="#266650" strokeOpacity="0.2" strokeWidth="1" />
        <line x1="28" y1="120" x2="292" y2="120" stroke="#266650" strokeOpacity="0.09" strokeWidth="1" />
        <line x1="28" y1="82" x2="292" y2="82" stroke="#266650" strokeOpacity="0.09" strokeWidth="1" />
        {/* Stepped future supply elevation */}
        <rect x="42" y="114" width="38" height="44" rx="2" fill="#266650" fillOpacity="0.45" />
        <rect x="92" y="88" width="38" height="70" rx="2" fill="#266650" fillOpacity="0.68" />
        <rect x="142" y="50" width="38" height="108" rx="2" fill="#266650" fillOpacity="0.92" />
        <rect x="192" y="74" width="38" height="84" rx="2" fill="#266650" fillOpacity="0.72" />
        <rect x="242" y="102" width="38" height="56" rx="2" fill="#266650" fillOpacity="0.38" />
        <path d="M61 104L111 78L161 40L211 64L261 92" stroke="#18222C" strokeOpacity="0.48" strokeWidth="1.4" />
        <circle cx="161" cy="40" r="4" fill="#FAF8F3" stroke="#266650" strokeWidth="1.75" />
      </svg>
    );
  }

  if (variant === 'site_selection') {
    return (
      <svg
        viewBox="0 0 320 200"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={className}
        aria-hidden="true"
      >
        <rect width="320" height="200" fill="#ECEFF3" />
        {/* Architectural coordinate grid */}
        <line x1="160" y1="22" x2="160" y2="178" stroke="#0B4B85" strokeOpacity="0.14" />
        <line x1="36" y1="100" x2="284" y2="100" stroke="#0B4B85" strokeOpacity="0.14" />
        <circle cx="160" cy="100" r="64" stroke="#0B4B85" strokeOpacity="0.16" strokeWidth="1" />
        <circle cx="160" cy="100" r="38" stroke="#0B4B85" strokeOpacity="0.26" strokeWidth="1" />
        <circle cx="160" cy="100" r="14" fill="#0B4B85" fillOpacity="0.12" stroke="#0B4B85" strokeWidth="1.5" />
        {/* Candidate pins */}
        <circle cx="192" cy="72" r="5" fill="#0B4B85" />
        <circle cx="128" cy="84" r="4.5" fill="#4B79A6" />
        <circle cx="176" cy="126" r="4.5" fill="#B05337" />
        <circle cx="114" cy="122" r="3.5" fill="#0B4B85" fillOpacity="0.5" />
        <path d="M160 100L192 72M160 100L128 84M160 100L176 126" stroke="#0B4B85" strokeOpacity="0.3" strokeWidth="1" />
      </svg>
    );
  }

  if (variant === 'park_comparison') {
    return (
      <svg
        viewBox="0 0 320 200"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={className}
        aria-hidden="true"
      >
        <rect width="320" height="200" fill="#F2ECE6" />
        {/* Modular campus architectural plan */}
        <rect x="40" y="42" width="76" height="48" rx="3" fill="#B05337" fillOpacity="0.82" />
        <rect x="126" y="42" width="52" height="48" rx="3" fill="#B05337" fillOpacity="0.38" />
        <rect x="188" y="42" width="92" height="48" rx="3" fill="#18222C" fillOpacity="0.12" />
        <rect x="40" y="102" width="52" height="56" rx="3" fill="#18222C" fillOpacity="0.14" />
        <rect x="102" y="102" width="96" height="56" rx="3" fill="#B05337" fillOpacity="0.58" />
        <rect x="208" y="102" width="72" height="56" rx="3" fill="#B05337" fillOpacity="0.26" />
        <line x1="28" y1="96" x2="292" y2="96" stroke="#18222C" strokeOpacity="0.12" />
      </svg>
    );
  }

  if (variant === 'asset_comparison') {
    return (
      <svg
        viewBox="0 0 320 200"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={className}
        aria-hidden="true"
      >
        <rect width="320" height="200" fill="#ECEAE4" />
        {/* Architectural tower elevation matrix */}
        <rect x="48" y="48" width="44" height="114" rx="2" fill="#18222C" fillOpacity="0.82" />
        <rect x="106" y="68" width="44" height="94" rx="2" fill="#0B4B85" fillOpacity="0.82" />
        <rect x="164" y="58" width="44" height="104" rx="2" fill="#4B79A6" fillOpacity="0.72" />
        <rect x="222" y="88" width="44" height="74" rx="2" fill="#18222C" fillOpacity="0.28" />
        {/* Fine floor strata */}
        <line x1="48" y1="84" x2="92" y2="84" stroke="#FAF8F3" strokeOpacity="0.32" />
        <line x1="48" y1="112" x2="92" y2="112" stroke="#FAF8F3" strokeOpacity="0.32" />
        <line x1="106" y1="96" x2="150" y2="96" stroke="#FAF8F3" strokeOpacity="0.32" />
        <line x1="106" y1="124" x2="150" y2="124" stroke="#FAF8F3" strokeOpacity="0.32" />
        <line x1="164" y1="92" x2="208" y2="92" stroke="#FAF8F3" strokeOpacity="0.32" />
        <line x1="28" y1="162" x2="292" y2="162" stroke="#18222C" strokeOpacity="0.22" />
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 320 200"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect width="320" height="200" fill="#EFECE4" />
      {/* Editorial monograph meridian geometry */}
      <circle cx="216" cy="100" r="68" stroke="#0B4B85" strokeOpacity="0.16" strokeWidth="1" />
      <circle cx="216" cy="100" r="44" stroke="#0B4B85" strokeOpacity="0.26" strokeWidth="1" />
      <circle cx="216" cy="100" r="20" fill="#0B4B85" fillOpacity="0.12" />
      <line x1="36" y1="68" x2="132" y2="68" stroke="#18222C" strokeOpacity="0.55" strokeWidth="2" />
      <line x1="36" y1="88" x2="114" y2="88" stroke="#18222C" strokeOpacity="0.22" strokeWidth="1.5" />
      <line x1="36" y1="104" x2="98" y2="104" stroke="#18222C" strokeOpacity="0.22" strokeWidth="1.5" />
      <line x1="36" y1="138" x2="72" y2="138" stroke="#0B4B85" strokeWidth="2" />
    </svg>
  );
}
