import { z } from 'zod';

/**
 * The editor's browser data (apps/web: content/model.ts ContentLibrary and
 * components/editor/workspace-model.ts Workspace). Only the outer shape and
 * size limits are checked here; each item is checked on its own during the
 * import, so one bad post doesn't block the rest.
 */
const item = z.record(z.string(), z.unknown());

export const localLibrarySchema = z
  .object({
    version: z.literal(1),
    authors: z.array(item).max(100).optional(),
    records: z.array(item).max(200),
    templates: z.array(item).max(100).optional(),
  })
  .loose();

export const localWorkspaceSchema = z
  .object({
    schemaVersion: z.literal(1),
    templateId: z.string().max(50),
    pages: z.array(item).min(1).max(200),
    parts: z.object({ header: z.unknown(), footer: z.unknown() }).loose(),
    articleTemplate: z.unknown().optional(),
  })
  .loose();

export const importRequestSchema = z
  .object({
    source: z
      .object({
        library: localLibrarySchema.optional(),
        workspace: localWorkspaceSchema.optional(),
      })
      .strict()
      .refine((s) => s.library || s.workspace, {
        message: 'Send library, workspace or both',
      }),
    options: z
      .object({
        /** Check everything and report, but save nothing. */
        dryRun: z.boolean().default(false),
        /** Replace the website's current drafts with the imported workspace. */
        replaceWebsite: z.boolean().default(false),
        /** Posts published in the browser go live here too (default: imported as drafts). */
        keepPublished: z.boolean().default(false),
        /** Local author id → an existing author profile here, instead of creating a new one. */
        authorMap: z.record(z.string().max(200), z.uuid()).default({}),
      })
      .strict()
      .prefault({}),
  })
  .strict();
export type ImportRequest = z.infer<typeof importRequestSchema>;

export interface LocalAuthor {
  id: string;
  displayName: string;
  bio: string;
}

/** A local author entry, or null if it can't be used. */
export function readAuthor(value: Record<string, unknown>): LocalAuthor | null {
  const id = value.id;
  const name =
    typeof value.displayName === 'string' ? value.displayName.trim() : '';
  if (typeof id !== 'string' || !id || id.length > 200 || !name) return null;
  return {
    id,
    displayName: name.slice(0, 80),
    bio: typeof value.bio === 'string' ? value.bio.trim().slice(0, 1000) : '',
  };
}

/**
 * Splits an old plain-text byline. backend.md: for the current local
 * fixtures only, "/", "&" and "," separate names.
 */
export function splitByline(byline: string): string[] {
  return [
    ...new Set(
      byline
        .split(/\s*(?:\/|&|,)\s*/)
        .map((n) => n.trim())
        .filter(Boolean),
    ),
  ];
}
