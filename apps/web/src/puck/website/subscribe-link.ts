/**
 * Whether a button or menu item asks people to subscribe: by where it leads, as in our
 * templates, or by its words, for owners who send it somewhere else.
 */
export function isSubscribeLink({ label = "", href = "" }: { label?: string; href?: string }) {
  return /(^|\/)#subscribe$|^\/subscribe(\/plan)?\/?([?#]|$)/i.test(href.trim()) || /\bsubscribe\b/i.test(label);
}
