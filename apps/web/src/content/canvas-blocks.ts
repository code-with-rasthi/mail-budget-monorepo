type CanvasTarget = Pick<Element, "closest">;

/**
 * Whether a press on the email canvas belongs to the layout, not to the article inside it.
 * The article's own block bar is drawn over the layout, so its buttons must not hand editing to the layout.
 */
export function pressesEmailLayout(target: CanvasTarget, layout: unknown, scope: "layout" | "content") {
  if (scope === "content" && target.closest("[data-puck-overlay]")) return false;
  return target.closest("[data-editor-drag-scope]") === layout;
}

/** Scrolls a layout or article block into view. A block that is already visible stays where it is. */
export function showCanvasBlock(page: ParentNode, id: string) {
  page.querySelector(`[data-puck-component="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
}
