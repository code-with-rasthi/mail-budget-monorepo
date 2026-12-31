import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    fileParallelism: false,
    // Some keep the real sending pace, and the machine may be busy.
    testTimeout: 20_000,
    // Deleting the 25,000 readers of the segment transfers test takes about 10 seconds, the default limit.
    hookTimeout: 60_000,
    // Tests never talk to Stripe, whatever key is in .env.
    env: { STRIPE_SECRET_KEY: '', STRIPE_WEBHOOK_SECRET: '', STRIPE_PUBLINN_WEBHOOK_SECRET: '' },
  },
});
