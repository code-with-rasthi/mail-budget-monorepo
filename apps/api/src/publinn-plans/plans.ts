/*
 * PUBLINN'S OWN PLANS: what a publication owner pays Publinn.
 * (Not the plans owners sell to their readers. Those are in src/payments.)
 *
 * This is the only place with plan names, prices, limits, features and their words.
 * Change something here, save, and restart the API. No other file needs a change.
 *
 * How to change it
 * - Name, description, price or a word: type the new one between the quotes.
 * - Price: a number such as 19 or 19.5, for one month, in `currency`. Use 0 for a free plan
 *   and 'contact' for a plan people have to ask for. Never change prices in Stripe itself.
 *   A new price is for new purchases: whoever pays already keeps their price until they
 *   change plan.
 * - Subscribers: a number without commas, such as 2500. Use 'custom' for a plan where
 *   each account gets its own number (set with the command in docs/publinn-plans.md).
 * - Feature: true (the plan has it) or false (it doesn't).
 * - Order: the screen shows the plans in this order. Keep the smallest first, because
 *   "you need the … plan" names the first plan in the list that is big enough, and moving
 *   to a later plan is an upgrade (at once), to an earlier one a downgrade (next month).
 *
 * Be careful
 * - NEVER rename or remove an `id`. It is saved with each account. Change `name` instead.
 * - A lower limit counts at once for everyone on that plan. Nothing is deleted, but
 *   accounts above it can't email their readers until they upgrade or remove some.
 *
 * Made a mistake? The API doesn't start and says what is wrong. To check before that:
 *   pnpm --filter @mail-budget/api test
 */
export const publinnPlans = {
  currency: 'USD',

  // The plan of every account that was never given another one.
  startPlan: 'free',

  // Warn the owner when this much of their subscriber limit is used.
  warnAtPercent: 80,

  plans: [
    {
      id: 'free',
      name: 'Free',
      description: 'Start your newsletter and website.',
      monthlyPrice: 0,
      subscribers: 2500,
      features: {
        ownWebsiteDomain: false,
        ownSendingDomain: false,
        paidPlansForReaders: false,
        designByOurTeam: false,
      },
    },
    {
      id: 'lite',
      name: 'Lite',
      description: 'Use your own domain and earn from your readers.',
      monthlyPrice: 19, // dummy
      subscribers: 100000,
      features: {
        ownWebsiteDomain: true,
        ownSendingDomain: true,
        paidPlansForReaders: true,
        designByOurTeam: false,
      },
    },
    {
      id: 'pro',
      name: 'Pro',
      description: 'More room for a growing audience.',
      monthlyPrice: 49, // dummy
      subscribers: 250000,
      features: {
        ownWebsiteDomain: true,
        ownSendingDomain: true,
        paidPlansForReaders: true,
        designByOurTeam: false,
      },
    },
    {
      id: 'enterprise',
      name: 'Enterprise',
      description: 'For large audiences, with design done for you.',
      monthlyPrice: 'contact',
      subscribers: 'custom',
      features: {
        ownWebsiteDomain: true,
        ownSendingDomain: true,
        paidPlansForReaders: true,
        designByOurTeam: true,
      },
    },
  ],

  words: {
    // Shown once, because every plan has these.
    everyPlan: [
      'A free Publinn web address',
      'Unlimited emails, every day and every month',
    ],
    features: {
      ownWebsiteDomain: 'Your own website domain',
      ownSendingDomain: 'Your own sending email domain',
      paidPlansForReaders: 'Paid plans for your readers',
      designByOurTeam: 'Website and email design by our team',
    },
    // {count} becomes the number.
    subscribers: 'Up to {count} subscribers',
    customSubscribers: 'A subscriber limit made for you',
    contactPrice: 'Contact us',
  },
};
