/**
 * Same rules as the editor's `contentUrl` (apps/web/src/content/render.ts):
 * absolute http(s), site-relative paths, and for links also #anchors,
 * mailto: and tel:. Empty is allowed while drafting. No protocol-relative
 * URLs, control characters or backslashes, so no javascript:/data: tricks.
 */
export function isSafeUrl(
  value: string,
  options: { image?: boolean } = {},
): boolean {
  const source = value.trim();
  if (!source) return true;
  // eslint-disable-next-line no-control-regex -- rejecting control characters is the point
  if (/[\u0000-\u0020\u007f\\]/.test(source) || source.startsWith('//'))
    return false;
  if (!options.image && /^(mailto:[^<>"\s]+|tel:\+?[\d().-]+)$/i.test(source))
    return true;
  if (source.startsWith('/') || (!options.image && source.startsWith('#')))
    return true;
  try {
    const url = new URL(source);
    return ['https:', 'http:'].includes(url.protocol) && !!url.hostname;
  } catch {
    return false;
  }
}
