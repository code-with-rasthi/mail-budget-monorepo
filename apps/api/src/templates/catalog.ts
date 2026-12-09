import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PuckDocument } from '../documents/puck-document.js';
import type { NewsletterDesign } from './template-design.js';

/** A website template: pages plus the documents every page shares. */
export interface WebsiteContent {
  pages: { key: string; title: string; path: string; data: PuckDocument }[];
  parts: {
    header: PuckDocument;
    footer: PuckDocument;
    articleLayout: PuckDocument;
  };
}

interface EntryBase {
  key: string;
  version: number;
  name: string;
  description: string;
}

/** One released catalog template, as stored in prisma/catalog/<key>.json. */
export type CatalogEntry =
  | (EntryBase & { kind: 'EMAIL'; design: NewsletterDesign })
  | (EntryBase & { kind: 'WEB'; website: WebsiteContent });

/** What a catalog entry stores in templates.content. */
export function catalogContent(entry: CatalogEntry): unknown {
  return entry.kind === 'EMAIL'
    ? { body: entry.design.body, email: entry.design.email }
    : entry.website;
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
