"use client";

import { useLayoutEffect, useState, type RefObject } from "react";

/** Keep the same element mounted through its CSS exit, including a rapid reopen. */
export function useExitPresence(open: boolean, element: RefObject<HTMLElement | null>) {
  const [previousOpen, setPreviousOpen] = useState(open);
  const [exiting, setExiting] = useState(false);
  if (open !== previousOpen) {
    setPreviousOpen(open);
    setExiting(!open);
  }

  useLayoutEffect(() => {
    if (!exiting || open) return;
    const durations = element.current ? getComputedStyle(element.current).transitionDuration : "";
    const milliseconds = durations.split(",").map(part => {
      const value = part.trim();
      return (Number.parseFloat(value) || 0) * (value.endsWith("ms") ? 1 : 1000);
    });
    const timer = window.setTimeout(() => setExiting(false), Math.max(0, ...milliseconds));
    return () => window.clearTimeout(timer);
  }, [open, exiting, element]);

  return open || exiting;
}
