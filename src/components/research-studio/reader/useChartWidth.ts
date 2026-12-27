'use client';

import { useLayoutEffect, useRef, useState } from 'react';

// 视口不等于图表宽度，尤其是并排阅读时。SVG 坐标直接用 CSS 像素。
export function useChartWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(320);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = (value: number) => {
      if (Number.isFinite(value) && value > 0) setWidth(Math.max(1, Math.floor(value)));
    };
    const measureElement = () => measure(el.getBoundingClientRect().width);
    measureElement();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measureElement);
      return () => window.removeEventListener('resize', measureElement);
    }
    const observer = new ResizeObserver(entries => {
      const entry = entries.find(row => row.target === el) ?? entries[0];
      if (entry) measure(entry.contentRect.width);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
}
