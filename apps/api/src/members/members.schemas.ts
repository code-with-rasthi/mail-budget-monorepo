import { z } from 'zod';

const role = z.enum(['OWNER', 'ADMIN', 'EDITOR', 'WRITER']);

export const updateMemberSchema = z
  .object({ role, status: z.enum(['ACTIVE', 'SUSPENDED']) })
  .partial()
  .strict()
  .refine(
    (v) => v.role !== undefined || v.status !== undefined,
    'Send a role or a status',
  );
export type UpdateMemberInput = z.infer<typeof updateMemberSchema>;

export const transferOwnershipSchema = z.strictObject({ userId: z.uuid() });

export const createInvitationSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .max(254)
    .pipe(z.email('Enter a valid email address')),
  role: role.default('WRITER'),
  sendEmail: z.boolean().default(false),
});
export type CreateInvitationInput = z.infer<typeof createInvitationSchema>;

const invitationToken = z.string().min(20).max(200);
export const invitationLinkSchema = z.object({ token: invitationToken });
export const acceptInvitationSchema = invitationLinkSchema.extend({
  verificationToken: invitationToken.optional(),
});
export type AcceptInvitationInput = z.infer<typeof acceptInvitationSchema>;

export const uuidParam = z.uuid();
