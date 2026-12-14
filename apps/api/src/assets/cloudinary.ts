import { createHash } from 'node:crypto';

/** Credentials from CLOUDINARY_URL, which has the form cloudinary://<api_key>:<api_secret>@<cloud_name>. */
export interface CloudinaryConfig {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
}

export const CLOUDINARY_URL_PATTERN =
  /^cloudinary:\/\/([^:@\s]+):([^@\s]+)@([\w-]+)\/?$/;

export function parseCloudinaryUrl(
  value: string | undefined,
): CloudinaryConfig | null {
  const match = value ? CLOUDINARY_URL_PATTERN.exec(value) : null;
  if (!match) return null;
  return {
    apiKey: decodeURIComponent(match[1]),
    apiSecret: decodeURIComponent(match[2]),
    cloudName: match[3],
  };
}

/**
 * Cloudinary's request signature: the parameters sorted by name, joined as
 * key=value with "&", the API secret appended, then SHA-1 in hex.
 * https://cloudinary.com/documentation/authentication_signatures
 */
export function signParams(
  params: Record<string, string | number | boolean>,
  apiSecret: string,
): string {
  const payload = Object.keys(params)
    .filter((k) => params[k] !== '' && params[k] !== undefined)
    .sort()
    .map((k) => `${k}=${String(params[k])}`)
    .join('&');
  return createHash('sha1')
    .update(payload + apiSecret)
    .digest('hex');
}

/** Public delivery URL for an uploaded image. f_auto,q_auto lets Cloudinary pick format and quality. */
export function deliveryUrl(cloudName: string, publicId: string): string {
  return `https://res.cloudinary.com/${cloudName}/image/upload/f_auto,q_auto/${publicId}`;
}
