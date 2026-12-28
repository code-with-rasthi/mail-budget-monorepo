# Who can read a post

Writers choose **Free**, **Sign-in required** or **Paid** for each post, in the editor under "Who can read it" and in the Send window. This is separate from "Who gets it", which picks who is emailed.

| Choice | `posts.audience` | Website | Email |
| --- | --- | --- | --- |
| Free | `EVERYONE` | Anyone | Whole post |
| Sign-in required | `FREE` | Signed-in subscribers | Whole post |
| Paid | `PAID` | Signed-in readers with tier `PAID` | Whole post for paid readers. Others get the opening and a "Keep reading" button |

"Who gets it" is `posts.email_audience`. Don't mix them up.

- The website follows the **published** version (`post_versions.audience`), so a change in the editor works after publishing.
- Paid needs a plan readers can buy now. Without one the API answers `409 paid_plan_required`. If the last plan goes away later, published paid posts stay locked and the paywall says there is no plan to choose.
- Contributors can't change it: it needs `posts.publish`.

## The opening

The API cuts the post (`apps/api/src/posts/post-opening.ts`): at most 120 words, 800 characters and a third of the text. Publinn decides this; owners have no setting. The rest is **never sent** to a browser without access: `GET /v1/public/sites/...` only has the opening. A signed-in reader's full post comes from `GET /v1/public/sites/:slug/session/posts/:postSlug`, which is never cached.

In a paid email, everything a writer puts in the email layout **around** the article still goes to everyone.

## Reader sign-in

1. The reader types their email in the sign-in popup or paywall. The answer is the same whether or not we know the address.
2. We email a link to the website's own address. It works once, for 30 minutes.
3. The link opens `/subscribe/sign-in`, which has a button. Only pressing it uses the link, because mail scanners open links.
4. The website sets a cookie on its own host, for 90 days, and sends the reader back to the article.

| What | Rule |
| --- | --- |
| Tokens | Random, saved only as hashes (`reader_sign_in_links`, `reader_sessions`), and valid for one publication |
| Cookie | `__Host-publinn_reader`: HttpOnly, Secure, SameSite=Lax. `publinn_reader` on a local computer |
| Limits | One link a minute and 5 an hour per address; 10 requests in 10 minutes per visitor |
| No email to | Addresses that bounced, complained or are on the do-not-send list |
| Return address | Only a path on the same website |
| Unsubscribed readers | Can sign in, and stay unsubscribed |

The API is on another host, so the browser never calls it with the session. The website's server reads the cookie and passes it in `X-Reader-Session`. That is why this also works on custom domains. Routes that change something check that the request came from the same website.

## The paywall and My account

The published website shows the paywall saved in **Globals → Article Page**. Text the owner wrote is shown exactly as they wrote it, also when it names a price. Our untouched sample text is replaced, field by field, with the real plan's name, price and free days (`isPaidSample` in `article-paywall.ts`; when you change a sample, add the old one to `EARLIER_SAMPLES`, because the editor saves samples into websites). Our own text doesn't say "Cancel any time" yet, although readers can now cancel by themselves. "Unlock now" opens the plan screen, then Stripe, then the article.

`/my-account` shows the reader's real details with the owner's layout. They can sign out and stop emails there. A reader with a plan sees its name, the price **they** pay, the status and the next date, with "Update card" and "Cancel plan". How these work is in [reader-payments.md](reader-payments.md#readers-managing-their-plan). A Paid reader without a plan was given access by the owner and has no buttons.

In the website **header**, buttons and menu items that ask people to subscribe are left out for Paid readers (`isSubscribeLink` in `apps/web/src/puck/website/subscribe-link.ts`): links to `#subscribe` or `/subscribe`, or with the word "subscribe". The server makes each page for one visitor and sends it with `no-store`. Only the website's content is cached, never who is signed in.

## Not used any more

`publications.paywall_preview` was the old "Paywall preview" switch in Email settings. It has no effect. The API still accepts it, so older open dashboards keep working; the field and column can be removed in a later release.
