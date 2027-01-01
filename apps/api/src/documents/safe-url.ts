/**
 * Same rules as the editor's `contentUrl` (apps/web/src/content/safe-url.ts):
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

const imageKeys = new Set([
  'src', 'image', 'thumbnail', 'icon', 'backgroundImage', 'backgroundImageMobile',
  'logo', 'logoSrc', 'logoUrl', 'logoLight', 'logoDark', 'lineLogoSrc',
]);
const linkKeys = new Set(['href', 'url']);
export const socialProfileKeys = new Set(['instagram', 'facebook', 'linkedin', 'tiktok', 'x']);

type UrlField = { owner: Record<string, unknown>; key: string; path: string; profile?: boolean };

/** Walk JSON props without a recursion limit. Callers validating Puck blocks
 * can skip top-level slots that the document validator checks separately.
 */
export function* unsafeUrlFields(doc: unknown, slots: readonly string[] = []) {
  const root = { doc };
  const pending: UrlField[] = [{ owner: root, key: 'doc', path: '' }];
  while (pending.length) {
    const field = pending.pop()!;
    const { owner, key, path } = field;
    const value = owner[key];
    if (typeof value === 'string') {
      // Buttons, process steps and form choices also use icon names.
      if (key === 'icon' && /^[a-z0-9_-]{1,100}$/i.test(value)) continue;
      const image = imageKeys.has(key);
      if (!image && !linkKeys.has(key) && !field.profile) continue;
      const max = key === 'backgroundImage' || key === 'backgroundImageMobile' ? 4096 : 2048;
      if (value.length > max) yield { ...field, message: `${key} is too long` };
      else if (!isSafeUrl(value, { image })) {
        yield {
          ...field,
          message: image
            ? 'Use an http(s) or site-relative image URL'
            : 'Use an http(s), relative, mailto: or tel: link',
        };
      }
    } else if (value && typeof value === 'object') {
      const children = value as Record<string, unknown>;
      for (const child of Object.keys(children).reverse()) {
        if (owner === root && slots.includes(child) && Array.isArray(children[child])) continue;
        pending.push({
          owner: children,
          key: child,
          path: path ? `${path}.${child}` : child,
          profile: key === 'profiles' && socialProfileKeys.has(child),
        });
      }
    }
  }
}
