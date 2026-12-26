import type { KeyboardEvent } from 'react';

const focusableSelector = [
  "a[href]", "summary", "iframe", "audio[controls]", "video[controls]",
  '[contenteditable]:not([contenteditable="false"])',
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

export function tabStops(panel: HTMLElement) {
  const candidates = Array.from(panel.querySelectorAll<HTMLElement>(focusableSelector)).filter(element => {
    if (element.matches(':disabled, input[type="hidden"]') || element.closest('[hidden], [inert]')) return false;
    if (element.hasAttribute('tabindex') && element.tabIndex < 0) return false;
    if (element.matches('summary') && !element.matches('details > summary:first-of-type') && !element.hasAttribute('tabindex')) return false;
    const visibility = getComputedStyle(element).visibility;
    if (visibility === 'hidden' || visibility === 'collapse') return false;
    for (let node: HTMLElement | null = element; node && node !== panel; node = node.parentElement) {
      if (getComputedStyle(node).display === 'none') return false;
      if (node.parentElement?.matches('details:not([open])') && !node.matches('summary:first-of-type')) return false;
    }
    return true;
  });
  const stops = candidates.filter(element => {
    if (!(element instanceof HTMLInputElement) || element.type !== 'radio' || !element.name) return true;
    const group = candidates.filter((other): other is HTMLInputElement => other instanceof HTMLInputElement
      && other.type === 'radio' && other.name === element.name && other.form === element.form);
    return element === (group.find(radio => radio.checked) ?? group[0]);
  });
  const order = (element: HTMLElement) => element.tabIndex > 0 ? element.tabIndex : Infinity;
  return stops.sort((a, b) => order(a) - order(b));
}

export function trapTab(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== "Tab") return;

  const focusable = tabStops(event.currentTarget);
  if (focusable.length === 0) {
    event.preventDefault();
    event.currentTarget.focus();
    return;
  }

  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  const outsideStops = !focusable.includes(document.activeElement as HTMLElement);
  if (event.shiftKey && (outsideStops || document.activeElement === first)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (outsideStops || document.activeElement === last)) {
    event.preventDefault();
    first.focus();
  }
}
