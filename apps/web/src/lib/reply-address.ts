/** Shown before creating a publication: the API saves the account email as its reply address. */
export const replyDefaultNotice = (email: string) =>
  "Subscribers’ replies go to " + email + ", and they can see it. You can change it later in Email settings.";

/** Under "Reply-to email" on the Email page, when there is an address. */
export const replyAddressHint = (canEdit: boolean) =>
  "Replies go here, and subscribers can see this address. " +
  (canEdit ? "You can change it at any time." : "An owner or admin can change it.");

/** What to do about a missing reply address, for people who can and can't change it. */
export const missingReplyAction = (canEdit: boolean) =>
  canEdit ? "Add a reply-to email to get them." : "Ask an owner or admin to add a reply-to email.";

/** Only a post's first publish emails subscribers, so only then can replies to it be lost. */
export const mayLoseReplies = (
  post: { sendEmail?: boolean; everPublished: boolean },
  replyToEmail: string | null,
) => post.sendEmail !== false && !post.everPublished && !replyToEmail?.trim();
