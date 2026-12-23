/**
 * Publication slugs become subdomains (<slug>.<root domain>), so they follow
 * DNS label rules: 3–40 chars of a-z, 0-9 and single hyphens, no hyphen at
 * either end.
 */
export const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9]|-(?!-)){1,38}[a-z0-9]$/;

// Names we may need for our own hosts, or that could be used to impersonate us.
export const RESERVED_SLUGS = new Set([
  'about',
  'account',
  'admin',
  'api',
  'app',
  'assets',
  'auth',
  'billing',
  'blog',
  'budgetly',
  'cdn',
  'dashboard',
  'dev',
  'docs',
  'editor',
  'email',
  'help',
  'home',
  'img',
  'images',
  'login',
  'logout',
  'mail',
  'mailbudget',
  'media',
  'news',
  'official',
  'preview',
  'publinn',
  'root',
  'security',
  'settings',
  'signup',
  'sites', // CNAME target for writers' own domains (sites.<SITE_DOMAIN>)
  'smtp',
  'staff',
  'staging',
  'static',
  'status',
  'support',
  'team',
  'test',
  'webmail',
  'www',
]);

export type SlugProblem = 'invalid' | 'reserved';

export function slugProblem(slug: string): SlugProblem | null {
  if (!SLUG_PATTERN.test(slug)) return 'invalid';
  if (RESERVED_SLUGS.has(slug)) return 'reserved';
  return null;
}

/** "Café Weekly!" → "cafe-weekly". May return '' or something too short; callers check. */
export function slugify(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
}
