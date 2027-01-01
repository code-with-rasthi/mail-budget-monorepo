const widths = [400, 800, 1600] as const;
const delivery = /^(https:\/\/res\.cloudinary\.com\/[\w-]+\/image\/upload\/)f_auto,q_auto\/([^/?#]+)(.*)$/;

export function responsiveImageSources(src: string): { src: string; srcSet?: string } {
  const match = delivery.exec(src);
  if (!match || /[\s\\]|[?&]__cld_token__=/.test(src)) return { src };
  const [, upload, firstSegment, remainder] = match;
  // A version or public ID can follow f_auto,q_auto. Leave chained transformations alone.
  if (remainder.startsWith("/")) {
    try {
      if (/^(?:[a-z]{1,3}_|\$|s--)|\//i.test(decodeURIComponent(firstSegment))) return { src };
    } catch {
      return { src };
    }
  }
  const variant = (width: typeof widths[number]) =>
    `${upload}c_limit,w_${width},f_auto,q_auto/${firstSegment}${remainder}`;
  return {
    src: variant(1600),
    srcSet: widths.map((width) => `${variant(width)} ${width}w`).join(", "),
  };
}

/**
 * The `sizes` of an article card's photo. "auto" is the width of the card, which is too small
 * for the tall cards: they crop a landscape photo that is drawn much wider than the card.
 */
export function articleCardSizes(variant: string): string {
  if (variant === "image-reveal") return "1000px";
  if (variant === "editorial" || variant === "overlay") return "800px";
  return variant === "compact" ? "auto, 45vw" : "auto, min(100vw, 800px)";
}
