/** Made-up plans for tests, so that nobody breaks a test by changing the real ones in plans.ts. */
export function testPlans() {
  const nothing = {
    ownWebsiteDomain: false,
    ownSendingDomain: false,
    paidPlansForReaders: false,
    designByOurTeam: false,
  };
  const most = {
    ...nothing,
    ownWebsiteDomain: true,
    ownSendingDomain: true,
    paidPlansForReaders: true,
  };
  return {
    currency: 'EUR',
    startPlan: 'seed',
    warnAtPercent: 50,
    plans: [
      {
        id: 'seed',
        name: 'Seed',
        description: 'Small.',
        monthlyPrice: 0 as number | string,
        subscribers: 4 as number | string,
        features: nothing,
      },
      {
        id: 'tree',
        name: 'Tree',
        description: 'Larger.',
        monthlyPrice: 7.5,
        subscribers: 6,
        features: most,
      },
      {
        id: 'forest',
        name: 'Forest',
        description: 'As large as you like.',
        monthlyPrice: 'contact',
        subscribers: 'custom',
        features: { ...most, designByOurTeam: true },
      },
    ],
    words: {
      everyPlan: ['Sunshine'],
      features: {
        ownWebsiteDomain: 'Own website',
        ownSendingDomain: 'Own sender',
        paidPlansForReaders: 'Selling to readers',
        designByOurTeam: 'Design',
      },
      subscribers: 'Up to {count} people',
      customSubscribers: 'Your own number',
      contactPrice: 'Ask us',
    },
  };
}
