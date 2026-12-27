# Mail Budget publication roles and team access

Mail Budget implements four roles for each publication: **Owner, Admin, Editor, and Writer**. A role applies to the selected publication. The same account can own one publication and write for another. The account that creates a publication becomes its first Owner. An **author profile** is a byline and does not itself grant access.

## Implemented permissions

| Action | Owner | Admin | Editor | Writer |
| --- | --- | --- | --- | --- |
| Open a publication and view its team roster | Yes | Yes | Yes | Yes |
| View pending invitations | Yes | Yes | — | — |
| Create, replace, or revoke invitations | Any role | Admin, Editor, Writer | — | — |
| Change roles, suspend, reactivate, or remove members | Any role, subject to owner protection | Non-owners, including other Admins | — | — |
| Grant Owner access | Yes | — | — | — |
| Leave a publication through the API | If another active Owner remains | Yes | Yes | Yes |
| Edit general publication settings, branding, and mailing address | Yes | Yes | — | — |
| Change email settings, welcome email design, and subscriber onboarding configuration | Yes | Yes | — | — |
| Delete the publication | Yes | — | — | — |
| Create, open, edit, or remove posts | All posts in the publication | All posts in the publication | All posts in the publication | Own drafts only |
| Request post review | Yes | Yes | Yes | Own drafts only |
| Publish or unpublish posts on the web | Yes | Yes | Yes | — |
| Assign authors to a post | Active profiles in the publication | Active profiles in the publication | Active profiles in the publication | Own active linked profile |
| Create, edit, archive, or restore author profiles | Yes | Yes | Yes | Edit own name, bio, and photo only |
| Create, rename, or delete post categories | Yes | Yes | Yes | Can read and use existing categories |
| View website drafts, saved email templates, and their versions | Yes | Yes | Yes | Yes |
| Create and edit website pages and shared parts, apply website templates, and publish the site | Yes | Yes | Yes | — |
| Create, edit, save, or archive reusable email templates | Yes | Yes | Yes | Can use existing templates for own drafts |
| Browse and upload publication images | Yes | Yes | Yes | Yes |
| View aggregate subscriber metrics and growth | Yes | Yes | Yes | — |
| View and search individual subscriber records, inspect interests, or generate an unsubscribe link | Yes | Yes | — | — |
| Import or export subscriber CSVs, apply a do-not-send list, or view transfer history | Yes | Yes | — | — |
| View published-site form settings and submissions | Yes | Yes | Yes | — |
| Rename or pause forms, resume submissions, or delete individual responses | Yes | Yes | — | — |
| Run the project’s workspace content import and view its history | Yes | Yes | — | — |
| Manage the dashboard’s demo domain controls | Yes | Yes | — | — |
| Create, edit, delete, or set live paid plans, view the Paid Plans overview and payment history, and see whether Stripe is connected | Yes | Yes | — | — |
| Connect Stripe, continue its setup, or view Stripe payouts and balance | Yes | — | — | — |
| See which [Publinn plan](publinn-plans.md) the publication follows (when plans are switched on) | Yes | Yes | Yes | — |
| See the account’s subscriber count and all Publinn plans | Yes | — | — | — |

### What each role is for

- **Owner** manages the publication, team, content, website, and subscriber operations. Owners can invite or promote another Owner. Only an Owner can delete a publication. Deletion marks it as deleted and removes it from the workspace for all members while preserving the stored content for recovery.
- **Admin** handles publication operations and content. Admins can invite, change, suspend, reactivate, and remove Admins, Editors, and Writers. They can see a pending Owner invitation. Only an Owner can replace or revoke it, manage an Owner’s membership, or grant the Owner role.
- **Editor** runs the editorial workflow. Editors can work across the publication’s posts, publish or unpublish them, manage authors and categories, and edit and publish the website. They can manage reusable email templates and see aggregate subscriber metrics. Editors can also read published-site form responses, which can contain contact details submitted by visitors. Individual newsletter subscriber records, transfers, and team management stay with Owners and Admins.
- **Writer** can work on drafts they created in that publication and select **Send for review**. This marks the draft for editorial review. An Editor, Admin, or Owner can publish it. Once a post is published, it is outside the Writer’s editable draft scope. A Writer can upload images, browse existing templates and categories, and edit the name, bio, and photo on their own linked byline.

## Team invitation and membership workflow

1. The Owner or Admin opens **Settings → Team**, enters the recipient’s email, selects a role, and chooses **Create invite link** or **Send invitation email**. The dashboard offers email delivery when the Resend API key and sender address are configured. If an attempted delivery fails, the generated link remains available to share manually.
2. The recipient opens the link and signs in or signs up with the invited email address. The API requires verified ownership of that address. An account with a verified email can accept directly. An unverified account requests a verification email and opens its link in the same signed-in browser session. That verification link expires after 15 minutes, and resending is limited to once per minute.
3. The API consumes the invitation and creates the membership with the assigned role in one transaction. The invitation expires after seven days and can be accepted once. Creating a replacement revokes the earlier pending link. Existing members, including suspended members, cannot use an invitation to create a second membership or regain access. A Writer who joins by invitation gets a linked author profile if one does not already exist.
4. Team managers see pending invitations separately from members and can change eligible members’ roles, suspend, reactivate, or remove them. Suspension retains the membership. Reactivation restores access under the member’s current role. Removal ends publication access and preserves the member’s author profile for existing bylines. The Team screen hides management controls on your own row. The API supports leaving, subject to the last-owner rule.

## Server-side enforcement

- The API looks up the caller’s active membership for every protected request with a publication ID. A non-member, suspended member, or caller targeting a deleted publication receives `404`. An active member trying an action outside the role’s permissions receives `403`. Dashboard controls use the permissions returned by the API, and the API also enforces them when requests are made directly.
- Membership records are unique per user and publication. Team rules also examine the target of a change. Only Owners can manage Owners, nobody can suspend themselves, and the last active Owner cannot be demoted, suspended, or removed. Membership changes use a transaction and lock the publication row so simultaneous changes cannot remove both remaining Owners.
- Invitation links are scoped to a publication, a role, and an email address. The database stores token hashes. Invitation listings omit both the original token and its hash. Acceptance rechecks the invitation, the account, and the session before granting access.
- Every active role can see the team roster, which includes member names, account email addresses, roles, statuses, and join dates. Pending invitation details are available to Owners and Admins. The separate subscriber record and CSV endpoints remain restricted to Owners and Admins.

## Current delivery and product limits

- Publishing posts or a website can make content live on the web. Newsletter sending, live campaign scheduling, and automated welcome-email delivery are disconnected. Publication email settings can be saved. The Resend integration described above handles team invitations and verification emails.
- The domain dashboard simulates adding and verifying custom domains. Live custom-domain provisioning and sender verification are outside those controls. Paid plans are saved and the Owner can connect Stripe in test mode. New readers can buy a live plan right after signing up on the website; see [Reader payments](reader-payments.md). They can’t sign in, cancel or change plan by themselves yet. Without `STRIPE_SECRET_KEY` the API reports payments as unavailable and the dashboard hides Paid Plans. When ownership is transferred, live plans go back to draft, because payments go to the new Owner’s Stripe account. The price preview under **Settings → Payments** is temporary.
- Subscriber growth uses aggregate subscriber data. Audience segmentation has been removed from the dashboard and API.

## Verification and code references

The permission, membership, and post-rule test suites passed **21 tests** in this review. The repository also contains database-backed tests for each invitation role, mailbox verification, role enforcement, tenant isolation, and subscriber transfers. Those suites were reviewed as source for this report.

- [Permission matrix](../apps/api/src/access/permissions.ts) and [publication access guard](../apps/api/src/access/publication-access.guard.ts)
- [Membership rules](../apps/api/src/members/member-rules.ts), [invitation service](../apps/api/src/members/invitations.service.ts), and [Team settings](../apps/web/src/components/dashboard/team-settings.tsx)
- [Post rules](../apps/api/src/posts/post-rules.ts), [subscriber routes](../apps/api/src/subscribers/subscribers.controller.ts), and [subscriber transfers](../apps/api/src/subscribers/subscriber-transfers.controller.ts)
- [Tenancy and invitation tests](../apps/api/test/tenancy.e2e-spec.ts) and [post workflow tests](../apps/api/test/posts.e2e-spec.ts)
