import { validateEnv } from './env.js';

describe('validateEnv', () => {
  const base = {
    DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
    JWT_SECRET: 'x'.repeat(32),
  };

  it('applies defaults', () => {
    expect(validateEnv(base)).toEqual({
      NODE_ENV: 'development',
      PORT: 4000,
      WEB_ORIGIN: 'http://localhost:3000',
      API_URL: 'http://localhost:4000',
      SITE_DOMAIN: 'mailbudget.app',
      RENDER_URL: 'http://localhost:3000/internal/render-email',
      SUBSCRIBER_TRANSFERS_ENABLED: true,
      READER_PAYMENT_FEE_PERCENT: 0,
      AUTOMATIONS_ADMISSION_ENABLED: false,
      AUTOMATIONS_DISPATCH_ENABLED: false,
      AUTOMATIONS_FORM_CONFIRMATION_ENABLED: false,
      PUBLINN_PLANS_ENABLED: false,
      ...base,
    });
  });

  it('takes a share of reader payments from 0 to 100, with two decimals', () => {
    const share = (READER_PAYMENT_FEE_PERCENT: string) =>
      validateEnv({ ...base, READER_PAYMENT_FEE_PERCENT })
        .READER_PAYMENT_FEE_PERCENT;
    expect(['', '0', '2.9', '4.35', '10', '33.33'].map(share)).toEqual([
      0, 0, 2.9, 4.35, 10, 33.33,
    ]);
    for (const wrong of ['-1', '101', '1.234', 'ten'])
      expect(() => share(wrong)).toThrow(/READER_PAYMENT_FEE_PERCENT/);
  });

  it('can pause subscriber transfers', () => {
    expect(
      validateEnv({ ...base, SUBSCRIBER_TRANSFERS_ENABLED: 'false' })
        .SUBSCRIBER_TRANSFERS_ENABLED,
    ).toBe(false);
  });

  it('keeps automation switches off until set to true', () => {
    const enabled = validateEnv({
      ...base,
      AUTOMATIONS_ADMISSION_ENABLED: 'true',
      AUTOMATIONS_DISPATCH_ENABLED: 'true',
      AUTOMATIONS_FORM_CONFIRMATION_ENABLED: 'true',
    });
    expect(enabled.AUTOMATIONS_ADMISSION_ENABLED).toBe(true);
    expect(enabled.AUTOMATIONS_DISPATCH_ENABLED).toBe(true);
    expect(enabled.AUTOMATIONS_FORM_CONFIRMATION_ENABLED).toBe(true);
    expect(
      validateEnv({ ...base, AUTOMATIONS_FORM_CONFIRMATION_URL: '' })
        .AUTOMATIONS_FORM_CONFIRMATION_URL,
    ).toBeUndefined();
    expect(
      validateEnv({
        ...base,
        AUTOMATIONS_FORM_CONFIRMATION_URL:
          'https://example.test/automations/confirm',
      }).AUTOMATIONS_FORM_CONFIRMATION_URL,
    ).toBe('https://example.test/automations/confirm');
    expect(() =>
      validateEnv({
        ...base,
        AUTOMATIONS_FORM_CONFIRMATION_URL: 'javascript:alert(1)',
      }),
    ).toThrow(/AUTOMATIONS_FORM_CONFIRMATION_URL/);
    expect(() =>
      validateEnv({ ...base, AUTOMATIONS_DISPATCH_ENABLED: 'yes' }),
    ).toThrow();
  });

  it('keeps Publinn plans off until the setting says true', () => {
    expect(
      validateEnv({ ...base, PUBLINN_PLANS_ENABLED: 'true' })
        .PUBLINN_PLANS_ENABLED,
    ).toBe(true);
    expect(() =>
      validateEnv({ ...base, PUBLINN_PLANS_ENABLED: 'yes' }),
    ).toThrow();
    expect(
      validateEnv({ ...base, PUBLINN_CONTACT_EMAIL: '' }).PUBLINN_CONTACT_EMAIL,
    ).toBeUndefined();
    expect(() =>
      validateEnv({ ...base, PUBLINN_CONTACT_EMAIL: 'not an email' }),
    ).toThrow();
  });

  it('normalizes SITE_DOMAIN and rejects URLs', () => {
    expect(
      validateEnv({ ...base, SITE_DOMAIN: ' Example.COM ' }).SITE_DOMAIN,
    ).toBe('example.com');
    expect(() =>
      validateEnv({ ...base, SITE_DOMAIN: 'https://example.com' }),
    ).toThrow(/SITE_DOMAIN/);
  });

  it('coerces PORT from a string', () => {
    expect(validateEnv({ ...base, PORT: '5000' }).PORT).toBe(5000);
  });

  it('rejects a missing or non-postgres DATABASE_URL', () => {
    expect(() => validateEnv({ JWT_SECRET: base.JWT_SECRET })).toThrow(
      /DATABASE_URL/,
    );
    expect(() => validateEnv({ ...base, DATABASE_URL: 'mysql://x' })).toThrow(
      /postgres/,
    );
  });

  it('rejects a missing or short JWT_SECRET', () => {
    expect(() => validateEnv({ DATABASE_URL: base.DATABASE_URL })).toThrow(
      /JWT_SECRET/,
    );
    expect(() => validateEnv({ ...base, JWT_SECRET: 'short' })).toThrow(
      /32 characters/,
    );
  });

  it('treats blank OAuth values as not set', () => {
    expect(
      validateEnv({ ...base, GOOGLE_CLIENT_ID: '' }).GOOGLE_CLIENT_ID,
    ).toBeUndefined();
  });

  it('accepts a cloudinary:// URL and rejects anything else', () => {
    expect(
      validateEnv({ ...base, CLOUDINARY_URL: 'cloudinary://k:s@cloud' })
        .CLOUDINARY_URL,
    ).toBe('cloudinary://k:s@cloud');
    expect(validateEnv({ ...base, CLOUDINARY_URL: '' }).CLOUDINARY_URL).toBe(
      undefined,
    );
    expect(() =>
      validateEnv({ ...base, CLOUDINARY_URL: 'https://cloud' }),
    ).toThrow(/CLOUDINARY_URL/);
  });

  it('starts without Stripe, and refuses a live Stripe key', () => {
    const off = validateEnv({
      ...base,
      STRIPE_SECRET_KEY: '',
      STRIPE_WEBHOOK_SECRET: '',
    });
    expect(off.STRIPE_SECRET_KEY).toBeUndefined();
    expect(off.STRIPE_WEBHOOK_SECRET).toBeUndefined();
    expect(
      validateEnv({ ...base, STRIPE_SECRET_KEY: 'sk_test_x' })
        .STRIPE_SECRET_KEY,
    ).toBe('sk_test_x');
    expect(() =>
      validateEnv({ ...base, STRIPE_SECRET_KEY: 'sk_live_x' }),
    ).toThrow(/must be a Stripe test key/);
  });
});
