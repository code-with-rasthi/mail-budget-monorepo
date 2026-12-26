import { testPlans } from '../../test/publinn-test-plans.js';
import { PlanCatalog } from './plan-catalog.js';
import { publinnPlans } from './plans.js';

type File = ReturnType<typeof testPlans>;
const catalog = new PlanCatalog(testPlans());
const plan = (planId: string, subscriberLimit: number | null = null) =>
  catalog.accountPlan({ planId, subscriberLimit });

it('the real plans file has no mistakes', () => {
  expect(() => new PlanCatalog(publinnPlans)).not.toThrow();
});

describe('a mistake in the plans file is explained', () => {
  it.each<[string, (file: File) => void, string]>([
    [
      'a price in words',
      (f) => (f.plans[1].monthlyPrice = '19'),
      'plans → Tree → monthlyPrice: Use a number',
    ],
    [
      'a negative price',
      (f) => (f.plans[1].monthlyPrice = -1),
      'plans → Tree → monthlyPrice',
    ],
    [
      'a price of a few cents, which Stripe refuses',
      (f) => (f.plans[1].monthlyPrice = 0.2),
      'plans → Tree → monthlyPrice: Use a number',
    ],
    [
      'a currency without cents',
      (f) => (f.currency = 'JPY'),
      'currency: Use a currency code with cents',
    ],
    [
      'a limit with a comma',
      (f) => (f.plans[0].subscribers = '2,500'),
      'plans → Seed → subscribers: Use a whole number',
    ],
    [
      'a forgotten feature',
      (f) =>
        delete (f.plans[2].features as Partial<File['plans'][0]['features']>)
          .ownSendingDomain,
      'plans → Forest → features → ownSendingDomain: Use true or false',
    ],
    [
      'a misspelt setting',
      (f) => Object.assign(f.plans[0], { prise: 1 }),
      'prise',
    ],
    [
      'two plans with one id',
      (f) => (f.plans[1].id = 'seed'),
      "Another plan already has the id 'seed'",
    ],
    [
      'a start plan that is gone',
      (f) => (f.startPlan = 'moss'),
      "startPlan: There is no plan with the id 'moss'",
    ],
    [
      'a start plan without a limit',
      (f) => (f.startPlan = 'forest'),
      'startPlan: The start plan needs a number',
    ],
    ['no plans', (f) => (f.plans = []), 'plans'],
    [
      'an unknown currency',
      (f) => (f.currency = 'euro'),
      'currency: Use a currency code',
    ],
    [
      'a missing word',
      (f) => (f.words.features.designByOurTeam = ' '),
      'words → features → designByOurTeam: Write a text',
    ],
    [
      'a text without {count}',
      (f) => (f.words.subscribers = 'Many'),
      'words → subscribers: Keep {count}',
    ],
  ])('%s', (_, breakIt, message) => {
    const file = testPlans();
    breakIt(file);
    expect(() => new PlanCatalog(file)).toThrow(message);
    expect(() => new PlanCatalog(file)).toThrow('src/publinn-plans/plans.ts');
  });

  it('nothing in it at all', () => {
    expect(() => new PlanCatalog(undefined)).toThrow('the file');
  });
});

describe('what an account may do', () => {
  it('starts on the start plan', () => {
    const start = catalog.accountPlan(null);
    expect(start).toMatchObject({
      id: 'seed',
      subscriberLimit: 4,
      known: true,
    });
    expect(start.allows('ownWebsiteDomain')).toBe(false);
    expect(plan('tree').allows('ownWebsiteDomain')).toBe(true);
  });

  it('uses the account’s own limit only on a custom plan', () => {
    expect(plan('forest', 900).subscriberLimit).toBe(900);
    expect(plan('forest').subscriberLimit).toBeNull();
    expect(plan('tree', 900).subscriberLimit).toBe(6);
  });

  it('warns near the limit, is full at it, and is over above it', () => {
    const states = [1, 2, 3, 4, 5].map((used) =>
      catalog.subscriberState(plan('seed'), used),
    );
    expect(states).toEqual(['ok', 'near', 'near', 'reached', 'over']);
    expect(catalog.subscriberState(plan('forest'), 1e6)).toBe('ok');
  });

  it('falls back to the start plan for an unknown id, but never stops the emails', () => {
    const lost = plan('moss');
    expect(lost).toMatchObject({ id: 'seed', known: false });
    expect(lost.allows('ownWebsiteDomain')).toBe(false);
    expect(catalog.subscriberState(lost, 1000)).toBe('reached');
  });
});

describe('messages', () => {
  it('name the first plan that has it', () => {
    expect(catalog.featureMessage(plan('seed'), 'ownSendingDomain')).toContain(
      'comes with the Tree plan',
    );
    expect(catalog.featureMessage(plan('tree'), 'designByOurTeam')).toContain(
      'comes with the Forest plan',
    );
    expect(catalog.limitMessage(plan('seed'))).toContain(
      'Tree plan holds up to 6',
    );
    expect(catalog.limitMessage(plan('tree'))).toContain(
      'Forest plan can hold more',
    );
  });

  it('name no plan when none has it', () => {
    const file = testPlans();
    for (const { features } of file.plans) features.designByOurTeam = false;
    const without = new PlanCatalog(file);
    const message = without.featureMessage(
      without.accountPlan(null),
      'designByOurTeam',
    );
    expect(message).toMatch(/not part of the Seed plan\.$/);
  });
});

it('shows the plans in the order and with the words of the file', () => {
  const { everyPlan, plans } = catalog.cards();
  expect(everyPlan).toEqual(['Sunshine']);
  expect(
    plans.map(({ name, price, monthly, subscribers }) => [
      name,
      price,
      monthly,
      subscribers,
    ]),
  ).toEqual([
    ['Seed', '€0', true, 'Up to 4 people'],
    ['Tree', '€7.50', true, 'Up to 6 people'],
    ['Forest', 'Ask us', false, 'Your own number'],
  ]);
  expect(plans[0].features).toContainEqual({
    text: 'Own website',
    included: false,
  });
});

describe('what can be paid for', () => {
  it('has a price, a fixed limit and is not where everybody starts', () => {
    expect(catalog.forSale('tree')).toEqual({
      id: 'tree',
      name: 'Tree',
      priceCents: 750,
      currency: 'EUR',
    });
    for (const id of ['seed', 'forest', 'moss'])
      expect(catalog.forSale(id)).toBeNull();
    const file = testPlans();
    file.plans[1].monthlyPrice = 19.99;
    expect(new PlanCatalog(file).forSale('tree')!.priceCents).toBe(1999);
    file.plans[1].subscribers = 'custom';
    expect(new PlanCatalog(file).forSale('tree')).toBeNull();
  });

  it('says what a smaller plan means', () => {
    const [tree, seed] = [plan('tree'), plan('seed')];
    expect(catalog.changeNotes(tree, seed, 5)).toEqual([
      expect.stringContaining('You have 5 subscribers, but Seed holds up to 4'),
      expect.stringContaining('Seed doesn’t include: Own website, Own sender'),
    ]);
    expect(catalog.changeNotes(seed, tree, 5)).toEqual([]);
  });
});
