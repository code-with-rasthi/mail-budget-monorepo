import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NewsletterDesign } from './template-design.js';

/** One released catalog template, as stored in prisma/catalog/<key>.json. */
export interface CatalogEntry {
  key: string;
  kind: 'EMAIL';
  version: number;
  name: string;
  description: string;
  design: NewsletterDesign;
}

export const CATALOG_DIR = join(
  import.meta.dirname,
  '..',
  '..',
  'prisma',
  'catalog',
);

export function readCatalog(dir = CATALOG_DIR): CatalogEntry[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as CatalogEntry);
}
