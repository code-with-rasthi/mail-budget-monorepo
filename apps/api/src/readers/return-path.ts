import { localPath } from '../common/local-path.js';

/** Where to go after signing in: a path on the same website, or the home page. */
export function safeReturnPath(raw: string | undefined): string {
  return (raw && raw.length <= 500 && localPath(raw)) || '/';
}
