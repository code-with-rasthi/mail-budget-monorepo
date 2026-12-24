/** Shown before creating a publication: the API saves the account email as its reply address. */
export const replyDefaultNotice = (email: string) =>
  "Subscribers’ replies go to " + email + ", and they can see it. You can change it later in Email settings.";

/** Under "Reply-to email" on the Email page, when there is an address. */
export const replyAddressHint =
  "Replies go here, and subscribers can see this address. You can change it at any time.";

/** What to do about a missing reply address. Only people who can change it are told. */
export const missingReplyAction = "Add a reply-to email to get them.";

/** Once a post was emailed its reply address can't change anymore. */
export const mayLoseReplies = (
  post: { sendEmail?: boolean; emailed: boolean },
  replyToEmail: string | null,
) => post.sendEmail !== false && !post.emailed && !replyToEmail?.trim();
