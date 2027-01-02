/** Puts the keyboard back where it was before a pop-up opened. */
export function returnFocus(opener: HTMLElement | null) {
  if (!opener?.isConnected) return;
  opener.focus();
  // An item in a menu is hidden once the menu has closed. The menu's button is still there.
  if (opener.ownerDocument.activeElement !== opener) opener.closest("details")?.querySelector("summary")?.focus();
}
