export function hasMapEscapeDialog() {
  return Array.from(document.querySelectorAll('dialog[open], [aria-modal="true"], [role="dialog"]:not([aria-modal="false"])'))
    .some(dialog => !dialog.closest('[hidden], [aria-hidden="true"], [inert]'));
}
