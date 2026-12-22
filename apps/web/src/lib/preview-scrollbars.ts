/** Isolated preview documents do not inherit the site's scrollbar styles. */
export function withHiddenScrollbars(html: string, { scrollable = true } = {}) {
  const overflow = scrollable ? "" : "html,body{overflow:hidden}";
  return html.replace(
    "</head>",
    `<style>*{scrollbar-width:none!important}*::-webkit-scrollbar{display:none!important}${overflow}</style></head>`,
  );
}
