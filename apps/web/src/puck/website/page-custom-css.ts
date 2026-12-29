import { CssSyntaxError, parse } from "postcss";

export const MAX_PAGE_CSS_LENGTH = 30_000;

const conditionalRules = new Set(["media", "supports", "container"]);

function hasResourceReference(value: string) {
  const decoded = value
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(
      /\\([0-9a-f]{1,6})(?:\r\n|[ \t\r\n\f])?|\\([^\r\n\f])/gi,
      (_, hex: string | undefined, escaped: string | undefined) =>
        hex ? String.fromCodePoint(Math.min(0x10ffff, Number.parseInt(hex, 16))) : (escaped ?? ""),
    );
  return /(?:^|[^\w-])(?:url|src|image|(?:-webkit-)?image-set)\s*\(/i.test(decoded);
}

export function pageCssError(source: string): string | undefined {
  if (source.length > MAX_PAGE_CSS_LENGTH) return "Custom CSS must be 30,000 characters or fewer.";
  if (/<\/?style\b/i.test(source)) return "Enter CSS rules without style tags.";

  try {
    // An unnamed PostCSS input gets a random ID, which opts this page out of prerendering.
    const sheet = parse(source, { from: "/publication-page.css", map: false });
    let error: string | undefined;
    sheet.walk((node) => {
      if (
        node.type === "atrule" &&
        (!conditionalRules.has(node.name.toLowerCase()) || !node.nodes)
      ) {
        error = "Use selectors and @media, @container or @supports blocks.";
      }
      if (node.type === "comment" && /^[#@]\s*sourceMappingURL\b/i.test(node.text.trim())) {
        error = "Remove the source map comment before applying this CSS.";
      }
      if (node.type === "decl" && hasResourceReference(node.value)) {
        error = "Set images and other media in the block settings.";
      }
      if (node.type === "decl" && node.parent?.type === "root") {
        error = "Wrap declarations in a selector, such as .my-section { ... }.";
      }
      if (error) return false;
    });
    return error;
  } catch (error) {
    return error instanceof CssSyntaxError
      ? "Line " + error.line + " " + error.reason
      : "This CSS could not be read.";
  }
}

export function scopedPageCss(source: unknown, scope: string) {
  if (
    typeof source !== "string" ||
    !source.trim() ||
    !/^[a-z0-9_:-]+$/i.test(scope) ||
    pageCssError(source)
  )
    return "";

  return '@scope ([data-page-css-scope="' + scope + '"]) {\n' + source + "\n}";
}
