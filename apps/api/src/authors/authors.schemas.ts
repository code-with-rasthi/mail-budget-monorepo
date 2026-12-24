import { z } from 'zod';

const fields = {
  displayName: z.string().trim().min(1, 'Name is required').max(80),
  bio: z.string().trim().max(1000).nullable(),
  avatarAssetId: z.uuid().nullable(),
  userId: z.uuid().nullable(),
  status: z.enum(['ACTIVE', 'ARCHIVED']),
};

export const createAuthorSchema = z
  .object({
    displayName: fields.displayName,
    bio: fields.bio.optional(),
    avatarAssetId: fields.avatarAssetId.optional(),
    userId: fields.userId.optional(), // link to a member; leave out for a guest author
  })
  .strict();
export type CreateAuthorInput = z.infer<typeof createAuthorSchema>;

export const updateAuthorSchema = z.object(fields).partial().strict();
export type UpdateAuthorInput = z.infer<typeof updateAuthorSchema>;

/** What a contributor may change on their own linked profile. */
export const SELF_EDITABLE: ReadonlySet<keyof UpdateAuthorInput> = new Set([
  'displayName',
  'bio',
  'avatarAssetId',
]);

export const listAuthorsQuerySchema = z.object({
  status: fields.status.optional(),
});
